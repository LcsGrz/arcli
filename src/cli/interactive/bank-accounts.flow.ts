import { AppError } from '../../lib/errors/app-error';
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
import { formatBankAccountLine } from '../../modules/config/config.presenter';
import type { ConfigChange, ConfigService } from '../../modules/config/config.service';
import { validateCbu, validateOptionalCbuAlias } from '../../modules/interactive/validators';
import { BACK, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { attentionPanel, noticePanel, withIcon, writeTerminalOutput } from '../../ui';
import { type Synchronous, withConfigService } from '../config-service';
import { openLocalClients } from '../local-clients';

import { askTextStep, type Choice, chooseOne, chooseStep, confirm } from './prompts';
import { SKIP_HINT } from './text-hints';

/**
 * "Cuentas bancarias" de Configuración: ver, agregar, eliminar y elegir la predeterminada, como `config agregar`,
 * `config eliminar` y `config establecer cuenta`. Las reglas son las de `modules/config/bank-accounts`.
 */

const ADD = Symbol('agregar');

function withAccounts<T>(run: (service: ConfigService) => Synchronous<T>): Synchronous<T> {
  return withConfigService<T>((service) => {
    service.ensureInitialized();

    return run(service);
  });
}

function readAccounts() {
  return withAccounts((service) => listBankAccounts(service.getConfig()));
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
  const config = withAccounts((service) => service.getConfig());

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
  const names = one ? owners[0] : `${owners.slice(0, -1).join(', ')} y ${owners.at(-1)}`;
  const last = listBankAccounts(config).accounts.length <= 1;
  const fix = last ? 'se la saques' : `${one ? 'le' : 'les'} elijas otra o se la saques`;

  return [`Es la cuenta habitual de ${names}: sus FCE van a dar error hasta que ${fix} en Clientes > Editar.`];
}

/** La fila de la lista: la predeterminada lo dice al lado. */
function accountChoice(account: BankAccount, predeterminada: BankAccount | undefined): Choice<BankAccount> {
  const isDefault = account.cbu === predeterminada?.cbu;

  return {
    description: isDefault ? 'Va en las FCE si no elegís otra' : undefined,
    name: formatBankAccountLine(account, isDefault),
    value: account,
  };
}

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
        const cbu = await askTextStep('CBU (22 dígitos):', {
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
        const alias = await askTextStep('Alias del CBU:', {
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
        const nombre = await askTextStep('Nombre corto, para elegirla:', {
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
      icons: { no: null, yes: null },
    }));

  showChange(
    'Cuenta guardada.',
    withAccounts((service) => service.addAccount(cbu, alias, { nombre, predeterminada })),
  );
}

/** El alias de una guardada, con el actual propuesto: Enter lo deja, y vacío o "-" lo borra. */
async function changeAlias(account: BankAccount): Promise<void> {
  const answer = await askTextStep(`Alias del CBU${account.alias ? ' ("-" para borrarlo)' : ''}:`, {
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

/** Usarla por defecto, cambiarle el alias o eliminarla (con confirmación). */
async function accountActions(account: BankAccount, isDefault: boolean): Promise<void> {
  const action = await chooseStep<'alias' | 'eliminar' | 'predeterminada'>(`¿Qué hacemos con ${account.nombre}?`, [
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
      description: account.alias ? `Ahora: ${account.alias}` : 'Ahora no tiene',
      name: 'Cambiar el alias',
      value: 'alias',
    },
    { description: 'Lo emitido no cambia', name: 'Eliminar', value: 'eliminar' },
  ]);

  if (action === BACK) {
    return;
  }

  if (action === 'alias') {
    await changeAlias(account);

    return;
  }

  if (action === 'predeterminada') {
    showChange(
      'Listo.',
      withAccounts((service) => service.repairValue('cuenta', account.nombre)),
    );

    return;
  }

  const notices = await habitualOwnersNotice(account);

  writeTerminalOutput(
    attentionPanel(
      'Eliminar cuenta',
      [`Se elimina ${formatBankAccount(account)} de la configuración.`, ...notices].join(' '),
    ),
  );

  if (
    await confirm('¿La eliminamos?', 'Sí, eliminar', 'No, dejarla', undefined, {
      compactTop: true,
      defaultAnswer: false,
    })
  ) {
    showChange(
      'Cuenta eliminada.',
      withAccounts((service) => service.repairUnset('cuenta', account.cbu)),
    );
  }
}

/** La lista de cuentas y "Agregar una cuenta", hasta "Volver". Sin cuentas, lo dice y ofrece agregar una. */
export async function runBankAccountsMenu(): Promise<void> {
  let last: BankAccount | typeof ADD | undefined;

  for (;;) {
    const { accounts, predeterminada } = readAccounts();

    if (accounts.length === 0) {
      if (last !== undefined) {
        return;
      }

      writeTerminalOutput(
        noticePanel(
          'Todavía no guardaste cuentas bancarias. Van en las facturas de crédito electrónica (FCE).',
          'muted',
        ),
      );

      // Abre otra pantalla o vuelve: sin íconos (UI-49).
      if (
        !(await confirm('¿Agregás una ahora?', 'Sí, agregar una cuenta', 'No, volver', undefined, {
          icons: { no: null, yes: null },
        }))
      ) {
        return;
      }

      last = ADD;
      await addAccount();
      continue;
    }

    const choice = await chooseOne<BankAccount | typeof ADD | typeof BACK>(
      'Cuentas bancarias',
      [
        ...accounts.map((account) => accountChoice(account, predeterminada)),
        { description: 'CBU, alias y un nombre corto', name: 'Agregar una cuenta', value: ADD },
      ],
      last === ADD ? ADD : accounts.find((account) => account.cbu === (last as BankAccount | undefined)?.cbu),
      { back: { label: withIcon('back', 'Volver'), value: BACK }, escapeValue: BACK, filter: true },
    );

    if (choice === BACK) {
      return;
    }

    last = choice;

    if (choice === ADD) {
      await addAccount();
      continue;
    }

    await accountActions(choice, choice.cbu === predeterminada?.cbu);
  }
}
