import { AppError } from '../../lib/errors/app-error';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { clientsWithHabitualAccount } from '../../modules/clients/client-habitual';
import { clientDisplayName } from '../../modules/clients/client-rules';
import {
  automaticBankAccountName,
  type BankAccount,
  describeInvalidBankAccountName,
  findBankAccount,
  formatBankAccount,
  listBankAccounts,
  parseBankAccountName,
} from '../../modules/config/bank-accounts';
import { formatBankAccountLine, formatBankAccountSheet } from '../../modules/config/config.presenter';
import type { ConfigChange, ConfigService } from '../../modules/config/config.service';
import { validateCbu, validateOptionalCbuAlias } from '../../modules/interactive/validators';
import { BACK, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { attentionPanel, noticePanel, writeTerminalOutput } from '../../ui';
import { withConfigService } from '../config-service';
import { confirmChange } from '../confirm-below';
import { openLocalClients } from '../local-clients';

import type { FilterListRow } from './filter-list';
import { askTextStep, chooseStep, confirm } from './prompts';
import { browseSavedList, runOptionMenu } from './saved-list-menu';
import { SKIP_HINT } from './text-hints';

/**
 * "Cuentas bancarias" de Configuración, armada como "Clientes": un menú con "Elegir una cuenta" y "Agregar una cuenta",
 * la lista de las guardadas y, de la elegida, su ficha con sus acciones (la predeterminada, el alias y eliminarla),
 * como `config agregar`, `config establecer cuenta` y `config eliminar`. Las reglas son las de
 * `modules/config/bank-accounts`.
 */

type AccountsOption = 'agregar' | 'elegir';

/** Con la config validada antes: una rota frena antes de escribir. */
function withAccounts<T>(run: (service: ConfigService) => T): T {
  return withConfigService((service) => {
    service.getConfig();

    return run(service);
  });
}

function readAccounts() {
  return withConfigService((service) => listBankAccounts(service.getConfig()));
}

/**
 * Cómo quedó la predeterminada después de un cambio. Los avisos del comando nombran comandos (`arcli config establecer
 * cuenta …`): acá se dice lo mismo en términos de esta pantalla.
 */
function defaultNotice({ config }: ConfigChange): string {
  const { accounts, predeterminada } = listBankAccounts(config);

  if (predeterminada) {
    return `La predeterminada es ${predeterminada.nombre}.`;
  }

  return accounts.length === 0 ? 'No quedan cuentas guardadas.' : 'No hay una predeterminada: elegila en la lista.';
}

function showChange(done: string, change: ConfigChange): void {
  writeTerminalOutput(noticePanel(`${done} ${defaultNotice(change)}`, 'success'));
}

/** Las bases que se arreglan volviendo a una copia (`detalles.motivo` de `LOCAL_DATA_ERROR`): dañada o de otra base. */
const RESTORABLE_REASONS: readonly unknown[] = ['danada', 'otra-base'];

/**
 * La agenda que no se pudo leer, como el aviso de `config eliminar cuenta` pero con la sugerencia de esta pantalla:
 * volver a una copia está en Configuración > Datos locales. Las otras (cerrar el otro ARCLI, permisos), como vienen.
 */
function unreadableAgendaNotice(error: unknown): string {
  const known = error instanceof AppError ? error : undefined;
  const restorable = known?.code === 'LOCAL_DATA_ERROR' && RESTORABLE_REASONS.includes(known.details?.motivo);
  const advice = restorable
    ? 'Para volver a una copia: Configuración > Datos locales > Restaurar una copia.'
    : known?.suggestion;
  const why = known ? ` ${known.message}` : '';

  return `No se pudo revisar si es la cuenta habitual de algún cliente.${why}${advice ? ` ${advice}` : ''}`;
}

/**
 * Antes de "¿La eliminamos?": a qué clientes guardados les queda esa cuenta como habitual (como `config eliminar
 * cuenta`, que avisa después) y dónde se cambia. Si es la última cuenta, no hay otra que elegir: solo se puede sacar.
 * Sin CUIT, nada. Si la agenda no se puede leer, se dice que no se pudo revisar, con qué hacer: eliminar la cuenta no
 * depende de la agenda. Sin `quiet`: con la base tomada se ve el spinner que espera.
 */
async function habitualOwnersNotice(account: BankAccount): Promise<string[]> {
  const config = withConfigService((service) => service.getConfig());

  if (config.cuit === undefined) {
    return [];
  }

  let owners: string[];

  try {
    const clients = await openLocalClients(config).store.list();

    owners = clientsWithHabitualAccount(clients, account).map((client) => clientDisplayName(client));
  } catch (error) {
    return [unreadableAgendaNotice(error)];
  }

  if (owners.length === 0) {
    return [];
  }

  const one = owners.length === 1;
  const names = joinWithAnd(owners);
  const last = listBankAccounts(config).accounts.length <= 1;
  const fix = last ? 'se la saques' : `${one ? 'le' : 'les'} elijas otra o se la saques`;

  return [`Es la cuenta habitual de ${names}: sus FCE van a dar error hasta que ${fix} en Clientes > Editar.`];
}

/** Antes de "¿La eliminamos?": si es la que se eligió para los PDF. Con `predeterminada` no: pasa a serlo otra. */
function pdfAccountNotice(account: BankAccount): string[] {
  const { pdfCuenta } = withConfigService((service) => service.getConfig());

  return pdfCuenta !== undefined && findBankAccount([account], pdfCuenta)
    ? [
        'Es la que sale en tus PDF para que te paguen: van a salir sin cuenta hasta que elijas otra en Modificar configuración.',
      ]
    : [];
}

/** Las filas de la lista, con la predeterminada marcada; se busca por nombre, CBU y alias. */
function accountRows(
  accounts: readonly BankAccount[],
  predeterminada: BankAccount | undefined,
): Array<FilterListRow<BankAccount>> {
  return accounts.map((account) => ({
    keywords: [account.nombre, account.cbu, account.alias].filter((word) => word !== undefined).join(' '),
    label: formatBankAccountLine(account, account.cbu === predeterminada?.cbu),
    short: account.nombre,
    value: account,
  }));
}

/** Debajo de la lista de cuentas. */
const ACCOUNTS_HELP = 'Escribí parte del nombre, el CBU o el alias.';

interface NewAccountState {
  readonly alias?: string;
  readonly cbu?: string;
  readonly nombre?: string;
}

/** CBU, alias y nombre, con el nombre automático propuesto. Se guarda al final: Esc no deja nada a medias. */
async function addAccount(): Promise<void> {
  const { accounts } = readAccounts();
  const steps: Array<WizardStep<NewAccountState>> = [
    {
      name: 'cbu',
      run: async (_state, { previous }) => {
        const cbu = await askTextStep('CBU (22 dígitos)', {
          previousAnswer: previous?.cbu,
          validate: (text) => {
            const valid = validateCbu(text);
            const saved = valid === true ? findBankAccount(accounts, text) : undefined;

            return saved ? `Ese CBU ya está guardado, en la cuenta ${saved.nombre}.` : valid;
          },
        });

        return cbu === BACK ? BACK : { cbu: cbu.trim() };
      },
    },
    {
      name: 'alias',
      dependsOn: ['cbu'],
      run: async (_state, { previous }) => {
        const alias = await askTextStep('Alias del CBU', {
          hint: SKIP_HINT,
          previousAnswer: previous?.alias,
          validate: validateOptionalCbuAlias,
        });

        return alias === BACK ? BACK : { alias: alias.trim() || undefined };
      },
    },
    {
      name: 'nombre',
      dependsOn: ['cbu'],
      run: async ({ cbu }, { previous }) => {
        const automatic = automaticBankAccountName(
          cbu ?? '',
          accounts.map((account) => account.nombre),
        );
        const nombre = await askTextStep('Nombre corto, para elegirla', {
          defaultValue: automatic,
          hint: '(por ejemplo, el banco)',
          previousAnswer: previous?.nombre,
          validate: (text) => {
            const name = parseBankAccountName(text);

            if (!name.ok) {
              return describeInvalidBankAccountName(name.reason);
            }

            const saved = findBankAccount(accounts, name.value);

            return saved ? `Ya hay una cuenta con el nombre ${saved.nombre}.` : true;
          },
        });

        return nombre === BACK ? BACK : { nombre: nombre.trim() || automatic };
      },
    },
  ];
  const answer = await runWizard(steps, {});

  if (!answer?.cbu) {
    return;
  }

  const { alias, cbu, nombre } = answer;
  // La primera ya es la predeterminada; con otras, se pregunta (como `--predeterminada`).
  const predeterminada =
    accounts.length > 0 &&
    (await confirm('¿La usamos como predeterminada?', 'Sí, usarla por defecto', 'No, dejar la de ahora', undefined, {
      defaultAnswer: false,
    }));

  showChange(
    'Cuenta guardada.',
    withAccounts((service) => service.addAccount(cbu, alias, { nombre, predeterminada })),
  );
}

/** El alias de una guardada, con el actual propuesto: Enter lo deja, y vacío o "-" lo borra. */
async function changeAlias(account: BankAccount): Promise<void> {
  const answer = await askTextStep(`Alias del CBU${account.alias ? ' ("-" para borrarlo)' : ''}`, {
    defaultValue: account.alias,
    hint: account.alias ? undefined : SKIP_HINT,
    validate: (text) => (text.trim() === '-' ? true : validateOptionalCbuAlias(text)),
  });

  if (answer === BACK) {
    return;
  }

  const alias = answer.trim() === '-' ? undefined : answer.trim() || undefined;

  if (alias === account.alias) {
    writeTerminalOutput(noticePanel('Sin cambios.', 'muted'));

    return;
  }

  showChange(
    alias === undefined ? 'Alias borrado.' : 'Alias guardado.',
    withAccounts((service) => service.changeAccountAlias(account.cbu, alias)),
  );
}

type SheetAction = 'alias' | 'eliminar' | 'predeterminada';

/** La ficha de la cuenta tal como está guardada ahora, o `undefined` si ya no está. */
function showSheet(account: BankAccount): BankAccount | undefined {
  const { accounts, predeterminada } = readAccounts();
  const current = accounts.find((candidate) => candidate.cbu === account.cbu);

  if (current) {
    writeTerminalOutput(formatBankAccountSheet(current, current.cbu === predeterminada?.cbu));
  }

  return current;
}

/** "¿La eliminamos?": el aviso con lo que pasa con los clientes y la confirmación. `true` si se eliminó. */
async function removeAccount(account: BankAccount): Promise<boolean> {
  const notices = [...pdfAccountNotice(account), ...(await habitualOwnersNotice(account))];

  const panel = attentionPanel(
    'Eliminar cuenta',
    [`Se elimina ${formatBankAccount(account)} de la configuración.`, ...notices].join(' '),
  );

  if (
    !(await confirmChange(
      panel,
      '¿La eliminamos?',
      'Sí, eliminar',
      'No, dejarla',
      'No se eliminó nada: la cuenta sigue guardada.',
    ))
  ) {
    return false;
  }

  showChange(
    'Cuenta eliminada.',
    withAccounts((service) => service.repairUnset('cuenta', account.cbu)),
  );

  return true;
}

/**
 * La ficha de la cuenta y qué hacer con ella: usarla como predeterminada, cambiarle el alias o eliminarla (con
 * confirmación). Después de cada cambio vuelve a mostrar la ficha; Esc vuelve a la lista, y eliminarla también.
 */
async function accountSheet(chosen: BankAccount): Promise<void> {
  let account = showSheet(chosen);
  let last: SheetAction | undefined;

  while (account) {
    const current: BankAccount = account;
    const isDefault = current.cbu === readAccounts().predeterminada?.cbu;
    const action = await chooseStep<SheetAction>(
      `¿Qué hacemos con ${current.nombre}?`,
      [
        ...(isDefault
          ? []
          : [
              {
                description: 'Va en las FCE si no elegís otra',
                name: 'Usar como predeterminada',
                value: 'predeterminada' as const,
              },
            ]),
        {
          description: current.alias ? `Ahora: ${current.alias}` : 'Ahora no tiene',
          name: 'Cambiar el alias',
          value: 'alias',
        },
        { description: 'Lo emitido no cambia', name: 'Eliminar', value: 'eliminar' },
      ],
      last,
    );

    if (action === BACK) {
      return;
    }

    last = action;

    if (action === 'eliminar') {
      if (await removeAccount(current)) {
        return;
      }

      continue;
    }

    if (action === 'alias') {
      await changeAlias(current);
    } else {
      showChange(
        'Listo.',
        withAccounts((service) => service.repairValue('cuenta', current.nombre)),
      );
    }

    account = showSheet(current);
  }
}

/**
 * "Elegir una cuenta": la lista con búsqueda; elegir una abre su ficha y, al volver, la lista de nuevo (con lo que
 * haya cambiado). Sin cuentas, lo dice y ofrece agregar una.
 */
async function chooseAccount(): Promise<void> {
  await browseSavedList<BankAccount, void>({
    add: addAccount,
    addLabel: 'una cuenta',
    emptyNotice: 'Todavía no guardaste cuentas bancarias. Van en las facturas de crédito electrónica (FCE).',
    help: ACCOUNTS_HELP,
    keyOf: (account) => account.cbu,
    load: () => readAccounts().accounts,
    // Siempre vuelve a la lista: nada de la ficha la corta.
    open: async (account) => {
      await accountSheet(account);
    },
    question: '¿Qué cuenta?',
    rows: (accounts) => accountRows(accounts, readAccounts().predeterminada),
  });
}

/** "Cuentas bancarias": elegir una (ver, modificar, eliminar) o agregar una, hasta "Volver". */
export function runBankAccountsMenu(): Promise<void> {
  return runOptionMenu<AccountsOption>(
    '¿Qué querés hacer con tus cuentas?',
    [
      {
        description: 'Para usarla como predeterminada, cambiarle el alias o eliminarla',
        name: 'Elegir una cuenta',
        value: 'elegir',
      },
      { description: 'CBU, alias y un nombre corto', name: 'Agregar una cuenta', value: 'agregar' },
    ],
    (option) => (option === 'agregar' ? addAccount() : chooseAccount()),
  );
}
