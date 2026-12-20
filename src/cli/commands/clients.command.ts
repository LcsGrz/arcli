import type { Command } from 'commander';
import type { Ora } from 'ora';

import { onceUntilFailure } from '../../lib/concurrency/once';
import { InputValidationError } from '../../lib/errors/app-error';
import {
  addClient,
  type ClientWriteOptions,
  editClient,
  type ExistingClient,
  findClient,
  findExistingClient,
  removeClient,
  showClient,
  updateExistingClient,
} from '../../modules/clients/client-actions';
import { clientDeleteConfirmationError } from '../../modules/clients/client-errors';
import { existingClientNotice, formatExistingClientAsText } from '../../modules/clients/client-existing.presenter';
import { ALL_HABITUAL_KEYS, HABITUAL_FLAGS, type HabitualKey } from '../../modules/clients/client-habitual';
import {
  CLEARABLE_CLIENT_FIELDS,
  type ClearableClientField,
  type ClientCountries,
  type ClientEditInput,
  type ClientInput,
} from '../../modules/clients/client-input';
import type { ClientPadronOptions } from '../../modules/clients/client-padron';
import type { StoredClient } from '../../modules/clients/client-store';
import {
  formatClientAsText,
  formatClientListAsText,
  formatClientRemovalAsText,
  formatClientRemovedText,
  serializeClientDetail,
  serializeClientList,
  serializeClientResult,
  serializeRemovedClient,
} from '../../modules/clients/clients.presenter';
import { resolveEnvironment } from '../../modules/config/arca-profile';
import { listBankAccounts } from '../../modules/config/bank-accounts';
import { type ArcliConfig, type ArcliEnvironment, isPadronLookupEnabled } from '../../modules/config/config.schemas';
import { EXPORT_LANGUAGE_HINT } from '../../modules/export/export.types';
import { BACK } from '../../modules/interactive/wizard';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import type { VoucherRecordStore } from '../../modules/vouchers/voucher-record-store';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { ArcaPadronGateway } from '../../services/arca/arca-padron.gateway';
import { systemClock } from '../../services/time/system-clock';
import {
  attentionNoticesPanel,
  noticePanel,
  writeTerminalError,
  writeTerminalJson,
  writeTerminalOutput,
  writeTerminalRaw,
} from '../../ui';
import { loadArcaRuntime } from '../arca-runtime';
import {
  createClientsAddHelp,
  createClientsEditHelp,
  createClientsHelp,
  createClientsRemoveHelp,
} from '../clients-help';
import { withConfigService } from '../config-service';
import { confirmBelow } from '../confirm-below';
import { createExportVoucherGateway } from '../export-voucher-gateway';
import { getGlobalOptions, registerEnvironmentOptions, registerJsonOption, resolveOutputJson } from '../global-options';
import { configureSpanishHelp } from '../help';
import { askExistingClientUpdate, nothingChangedPanel } from '../interactive/client-existing';
import { chooseOne, isPromptCancellation } from '../interactive/prompts';
import { type LocalClients, openLocalClients } from '../local-clients';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords } from '../local-records';
import { queryWithSpinner, startSpinner } from '../spinner';

import { registerIvaReceptorOptions } from './billing.command.options';
import { resolveIvaReceptorFlags } from './billing.command.shortcuts';
import { type OptionValues, pickString } from './option-values';

/*
 * CLIENTES-1: `arcli clientes [texto]`, `clientes ver`, `agregar`, `editar` y `eliminar`. Una agenda de clientes en
 * esta computadora (`datos/<CUIT>/clientes.db`), sin ARCA salvo el padrón al agregar. Los casos de uso están en
 * src/modules/clients/client-actions.ts y la base, en src/cli/local-clients.ts: acá solo se leen los flags y se
 * escribe la salida.
 */

interface ClientsContext {
  readonly clients: LocalClients;
  readonly config: ArcliConfig;
  /** El de `--testing` o `--produccion`, o el de la config. */
  readonly environment: ArcliEnvironment;
  readonly json: boolean;
}

/** La config, el entorno y la salida; sin CUIT, `CONFIGURATION_ERROR` antes de tocar nada. */
function createContext(command: Command): ClientsContext {
  const config = withConfigService((service) => service.getConfig());
  const environment = resolveEnvironment(getGlobalOptions(command), config);
  const json = resolveOutputJson(command, config);

  return { clients: openLocalClients(config, { quiet: json }), config, environment, json };
}

const isTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

/**
 * Los avisos en texto, en un panel de atención con de qué son (`Padrón`, `Datos locales`): en stderr, así stdout
 * queda con la ficha. Alineados a la izquierda: suelen ser de varias líneas, con qué hacer.
 */
function writeWarnings(title: string, warnings: readonly string[]): void {
  if (warnings.length > 0) {
    writeTerminalError(() => attentionNoticesPanel(title, warnings));
  }
}

/** `--email` se repite: cada uno se suma a la lista. */
const collect = (value: string, previous: string[] | undefined) => [...(previous ?? []), value];

/** El flag que vacía ese dato: `emails` es `--sin-email`, `nombreFantasia`, `--sin-nombre-fantasia`. */
function clearFlagWord(field: ClearableClientField): string {
  return field === 'emails' ? 'email' : field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** La clave de commander de `--sin-<dato>`: `sinNombreFantasia`. */
function clearOptionKey(field: ClearableClientField): string {
  const word = clearFlagWord(field);

  return `sin${word.charAt(0).toUpperCase()}${word.slice(1).replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())}`;
}

/** Lo que dice la ayuda de cada `--sin-<dato>`. */
const CLEAR_DESCRIPTIONS: Readonly<Record<ClearableClientField, string>> = {
  alias: 'sacarle el alias (se lo encuentra por su documento)',
  contacto: 'vaciar el contacto',
  domicilio: 'vaciar el domicilio',
  emails: 'vaciar los emails',
  nombreFantasia: 'vaciar el nombre de fantasía',
  notas: 'vaciar las notas',
  telefono: 'vaciar el teléfono',
};

/**
 * Los valores habituales: lo que se usa al facturarle con `--cliente` si no se escribe otra cosa. Con los nombres de
 * facturar; van a la familia del cliente (uno del exterior, a la E).
 */
const HABITUAL_OPTIONS: Readonly<Record<HabitualKey, { readonly description: string; readonly value: string }>> = {
  alicuotaIva: { description: 'valor habitual en A y B: la alícuota de IVA (21, 10.5, general…)', value: '<tasa>' },
  codigoMoneda: { description: 'valor habitual: la moneda (PES, DOL, USD…)', value: '<codigo>' },
  concepto: { description: 'valor habitual en A, B y C: productos, servicios o productos-servicios', value: '<tipo>' },
  condicionVenta: { description: 'valor habitual en A, B y C: la condición de venta del PDF', value: '<texto>' },
  cuenta: {
    description: 'valor habitual en la factura FCE: una cuenta bancaria guardada en la config (se guarda su nombre)',
    value: '<nombre|CBU>',
  },
  descripcion: { description: 'valor habitual: la descripción del comprobante', value: '<texto>' },
  formaPago: { description: 'valor habitual en la E: la forma de pago', value: '<texto>' },
  idioma: { description: `valor habitual en la E: el idioma (${EXPORT_LANGUAGE_HINT})`, value: '<codigo>' },
  incoterm: { description: 'valor habitual en la E: el incoterm (FOB…)', value: '<codigo>' },
  tipoExpo: {
    description: 'valor habitual en la E: el tipo de exportación (1 bienes, 2 servicios, 4 otros)',
    value: '<1|2|4>',
  },
};

/** La clave de commander de un flag: `--condicion-venta` es `condicionVenta`; con `sin`, `sinCondicionVenta`. */
function optionKey(flag: string, prefix = ''): string {
  const camel = flag.slice(2).replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());

  return prefix ? `${prefix}${camel.charAt(0).toUpperCase()}${camel.slice(1)}` : camel;
}

function registerHabitualOptions(command: Command): Command {
  for (const key of ALL_HABITUAL_KEYS) {
    command.option(`${HABITUAL_FLAGS[key]} ${HABITUAL_OPTIONS[key].value}`, HABITUAL_OPTIONS[key].description);
  }

  return command;
}

/** Los valores habituales escritos, con las claves de `--cargar`; sin ninguno, nada. */
function readHabitual(options: OptionValues): ClientInput['habitual'] {
  const entries = ALL_HABITUAL_KEYS.flatMap((key) => {
    const value = pickString(options[optionKey(HABITUAL_FLAGS[key])]);

    return value === undefined ? [] : [[key, value] as const];
  });

  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** Los flags de los datos del cliente: los de `agregar`, que `editar` repite. */
function registerClientDataOptions(command: Command, verb: 'agregar' | 'editar'): Command {
  const replaces = verb === 'editar' ? '; reemplaza la lista' : '';

  registerIvaReceptorOptions(
    command
      .option('--cuit <numero>', 'CUIT del cliente')
      .option('--cuil <numero>', 'CUIL del cliente')
      .option('--dni <numero>', 'DNI del cliente')
      .option('--nombre <texto>', 'razón social o nombre y apellido')
      .option('--nombre-fantasia <texto>', 'nombre de fantasía, para reconocerlo y buscarlo')
      .option(
        '--alias <texto>',
        'nombre corto para encontrarlo (`acme`); no es el alias del CBU de la FCE. No puede ser solo números',
      ),
    'condición de IVA, con los valores de facturar (alias: --ir)',
  );

  return registerHabitualOptions(
    command
      .option('--domicilio <texto>', 'domicilio')
      .option('--email <direccion>', `email; repetilo para varios${replaces}`, collect)
      .option('--telefono <texto>', 'teléfono')
      .option('--contacto <texto>', 'persona de contacto')
      .option('--notas <texto>', 'notas propias')
      .option(
        '--pais-destino <pais>',
        'cliente del exterior: el código de ARCA del país (212) o su nombre (con nombre, consulta la tabla de ARCA)',
      )
      .option('--cuit-pais <numero>', 'cliente del exterior: el CUIT del país')
      .option('--id-impositivo <texto>', 'cliente del exterior: su ID impositivo'),
  );
}

/**
 * La condición de IVA de `--iva-receptor`, `--ir` o un `--ir-*`, como al facturar: `--iva-receptor` y `--ir` con valores
 * distintos, o uno de ellos con un `--ir-*`, es el mismo error que al facturar, con `detalles.campo` como los demás datos
 * del cliente (al facturar, `detalles` sigue en `null`).
 */
function readIvaCondition(options: OptionValues): string | undefined {
  try {
    return resolveIvaReceptorFlags(options);
  } catch (error) {
    if (error instanceof InputValidationError) {
      throw new InputValidationError(error.message, { campo: 'condicionIva' }, error.suggestion);
    }

    throw error;
  }
}

/** Lo escrito en los flags, como lo recibe el núcleo: solo lo que se pasó. */
function readClientInput(options: OptionValues): ClientInput {
  const input: ClientInput = {
    alias: pickString(options.alias),
    condicionIva: readIvaCondition(options),
    contacto: pickString(options.contacto),
    cuil: pickString(options.cuil),
    cuit: pickString(options.cuit),
    cuitPais: pickString(options.cuitPais),
    dni: pickString(options.dni),
    domicilio: pickString(options.domicilio),
    emails: Array.isArray(options.email) ? (options.email as string[]) : undefined,
    idImpositivo: pickString(options.idImpositivo),
    nombre: pickString(options.nombre),
    nombreFantasia: pickString(options.nombreFantasia),
    notas: pickString(options.notas),
    paisDestino: pickString(options.paisDestino),
    telefono: pickString(options.telefono),
    habitual: readHabitual(options),
  };

  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as ClientInput;
}

function readClientEditInput(options: OptionValues): ClientEditInput {
  const clear = CLEARABLE_CLIENT_FIELDS.filter((field) => options[clearOptionKey(field)] === true);
  const clearHabitual = ALL_HABITUAL_KEYS.filter((key) => options[optionKey(HABITUAL_FLAGS[key], 'sin')] === true);

  return {
    ...readClientInput(options),
    ...(clear.length > 0 ? { clear } : {}),
    ...(clearHabitual.length > 0 ? { clearHabitual } : {}),
  };
}

/**
 * El padrón para completar al agregar o con `editar --padron`: se arma recién al consultar, así sin certificado queda
 * en un aviso. Mientras consulta, el spinner (sin `--json`).
 */
function padronOptions(command: Command, context: ClientsContext, enabled: boolean): ClientPadronOptions {
  return {
    clock: systemClock,
    enabled,
    environment: context.environment,
    gateway: () => {
      const runtime = loadArcaRuntime(getGlobalOptions(command));
      const gateway = new ArcaPadronGateway(new ArcaClientFactory().create(runtime));

      return {
        getTaxpayer: (cuit) =>
          queryWithSpinner(context.json ? null : 'Consultando el padrón...', () => gateway.getTaxpayer(cuit)),
      };
    },
  };
}

/**
 * La tabla de países de ARCA (WSFEX), para `--pais-destino` con un nombre: el núcleo la pide solo entonces (con un
 * código, sin red). Es la de `arcli fe`, con el mismo gateway y su caché, y necesita el certificado. Una vez por corrida:
 * `agregar` en una terminal la usa para comparar con uno que ya está y otra vez para guardarlo.
 */
function countriesOf(command: Command, context: ClientsContext): ClientCountries {
  return onceUntilFailure(() => {
    const runtime = loadArcaRuntime(getGlobalOptions(command));

    return queryWithSpinner(context.json ? null : 'Consultando los países en ARCA...', () =>
      createExportVoucherGateway(runtime).getDestinationCountries(),
    );
  });
}

/**
 * `ver`: la base de comprobantes del entorno, para los últimos; sin base, ninguno (no la crea). Si está tomada, el
 * spinner de la espera (sin `--json`). Si no se puede leer, el núcleo sigue sin ellos y con un aviso.
 */
function voucherRecordsOf(context: ClientsContext): Pick<VoucherRecordStore, 'findByReceiver'> {
  let spinner: Ora | null = null;
  const store = openLocalVoucherRecords(
    { config: context.config, cuit: Number(context.config.cuit), environment: context.environment },
    {
      onWaiting: () => {
        if (!spinner && !context.json) {
          spinner = startSpinner(LOCAL_RECORDS_BUSY_TEXT);
        }
      },
    },
  );

  return {
    async findByReceiver(numeroDocumento, limit, clienteId) {
      try {
        return await store.findByReceiver(numeroDocumento, limit, clienteId);
      } catch (error) {
        throw toLocalDataAppError(error, 'read', { base: 'comprobantes', environment: context.environment });
      } finally {
        spinner?.stop();
        spinner = null;
      }
    },
  };
}

/** Los avisos de una corrida: los del caso de uso y las copias diarias que no se hicieron. */
const warningsOf = (context: ClientsContext, warnings: readonly string[] = []) => [
  ...warnings,
  ...context.clients.takeBackupWarnings(),
];

/** Los títulos de los avisos en texto. */
const PADRON_WARNINGS = 'Padrón';
const LOCAL_DATA_WARNINGS = 'Datos locales';

/**
 * Lo que sale de `agregar` y `editar`: el `Cliente` con `avisos`, o la ficha (con el pie `GUARDADO` si se guardó algo:
 * `editar --padron` en testing no guarda nada) y los avisos en stderr: los del padrón y los de las copias, cada uno
 * con su título.
 */
function writeResult(
  context: ClientsContext,
  result: { client: StoredClient; warnings: readonly string[] },
  saved: boolean,
): void {
  if (context.json) {
    writeTerminalJson(serializeClientResult({ client: result.client, warnings: warningsOf(context, result.warnings) }));

    return;
  }

  writeTerminalOutput(
    formatClientAsText(result.client, { bankAccounts: listBankAccounts(context.config).accounts, saved }),
  );
  writeWarnings(PADRON_WARNINGS, result.warnings);
  writeWarnings(LOCAL_DATA_WARNINGS, context.clients.takeBackupWarnings());
}

async function listClients(text: string | undefined, command: Command): Promise<void> {
  const context = createContext(command);
  const clients = await context.clients.store.list(text);

  if (context.json) {
    writeTerminalJson(serializeClientList(clients));

    return;
  }

  writeTerminalOutput(formatClientListAsText(clients, text));
}

async function viewClient(ref: string, command: Command): Promise<void> {
  const context = createContext(command);
  const { client, vouchers, warnings } = await showClient(
    { clients: context.clients.store, vouchers: voucherRecordsOf(context) },
    ref,
  );

  if (context.json) {
    writeTerminalJson(serializeClientDetail(client, vouchers, warnings));

    return;
  }

  writeTerminalOutput(
    formatClientAsText(client, {
      bankAccounts: listBankAccounts(context.config).accounts,
      latest: { environment: context.environment, vouchers },
    }),
  );
  // La base de comprobantes que no se pudo leer.
  writeWarnings(LOCAL_DATA_WARNINGS, warnings);
}

/**
 * Uno que ya está, en una terminal: lo distinto en un panel de atención y qué hacer, en "No" al empezar. "No" deja todo
 * como está, con un aviso gris y sin error; sin nada distinto, lo dice y tampoco es error. Lo que se actualiza sale
 * como al editar: la ficha con el pie `GUARDADO`.
 */
async function resolveExistingClient(
  context: ClientsContext,
  existing: ExistingClient,
  options: ClientWriteOptions,
): Promise<void> {
  if (existing.differences.length === 0) {
    writeTerminalOutput(
      noticePanel(`${existingClientNotice(existing)} Los datos coinciden con los guardados.`, 'info'),
    );

    return;
  }

  // Como `confirmBelow`: una sola línea en blanco entre el panel y la pregunta.
  writeTerminalRaw(`\n${formatExistingClientAsText(existing, options.bankAccounts)}\n`);

  const answer = await askExistingClientUpdate(
    existing,
    (message, choices, defaultValue) => chooseOne(message, choices, defaultValue, { compactTop: true }),
    options.bankAccounts,
  );

  if (answer === BACK || answer.action === 'dejar') {
    writeTerminalOutput(nothingChangedPanel());

    return;
  }

  const result = await updateExistingClient(context.clients.store, existing, { ...options, campos: answer.campos });

  if (!result.saved) {
    writeTerminalOutput(nothingChangedPanel());

    return;
  }

  writeResult(context, result, true);
}

/**
 * `agregar`. En una terminal y sin `--json`, uno que ya está (`findExistingClient`) se compara y se pregunta qué hacer;
 * si no, `addClient` lo rechaza con `CLIENT_ALREADY_EXISTS`, como `eliminar` sin `--confirmar`.
 */
async function addClientCommand(options: OptionValues, command: Command): Promise<void> {
  const context = createContext(command);
  const input = readClientInput(options);
  const enabled = isPadronLookupEnabled(context.config) && options.sinPadron !== true;
  const writeOptions: ClientWriteOptions = {
    bankAccounts: listBankAccounts(context.config).accounts,
    countries: countriesOf(command, context),
    padron: padronOptions(command, context, enabled),
  };

  if (!context.json && isTerminal()) {
    const existing = await findExistingClient(context.clients.store, input, writeOptions);

    if (existing) {
      await resolveExistingClient(context, existing, writeOptions);

      return;
    }
  }

  writeResult(context, await addClient(context.clients.store, input, writeOptions), true);
}

async function editClientCommand(ref: string, options: OptionValues, command: Command): Promise<void> {
  const context = createContext(command);
  const input = readClientEditInput(options);
  const result = await editClient(context.clients.store, ref, input, {
    bankAccounts: listBankAccounts(context.config).accounts,
    countries: countriesOf(command, context),
    padron: padronOptions(command, context, true),
    refreshFromPadron: options.padron === true,
  });

  writeResult(context, result, result.saved);
}

/**
 * Antes de eliminar: con `--confirmar`, nada. Sin terminal o con `--json`, `CLIENT_DELETE_CONFIRMATION`. En una
 * terminal, muestra quién es y qué pasa con lo guardado, y pregunta; "No" o Ctrl+C, el mismo error, sin tocar nada.
 */
async function confirmRemoval(client: StoredClient, context: ClientsContext, confirmed: boolean): Promise<void> {
  if (confirmed) {
    return;
  }

  if (context.json || !isTerminal()) {
    throw clientDeleteConfirmationError();
  }

  try {
    if (await confirmBelow(formatClientRemovalAsText(client), '¿Lo eliminamos?', 'Sí, eliminar', 'No, dejarlo')) {
      return;
    }
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }
  }

  throw clientDeleteConfirmationError();
}

async function removeClientCommand(ref: string, options: OptionValues, command: Command): Promise<void> {
  const context = createContext(command);
  const client = await findClient(context.clients.store, ref);

  await confirmRemoval(client, context, options.confirmar === true);

  const removed = await removeClient(context.clients.store, client);
  const warnings = warningsOf(context);

  if (context.json) {
    writeTerminalJson(serializeRemovedClient(removed, warnings));

    return;
  }

  writeTerminalOutput(formatClientRemovedText(removed));
  writeWarnings(LOCAL_DATA_WARNINGS, warnings);
}

const CLIENT_ARGUMENT = 'el cliente: su alias, su documento (con o sin guiones) o su id';

export function registerClientsCommand(program: Command): void {
  const clientsCommand = registerJsonOption(
    program
      .command('clientes')
      .argument('[texto]', 'buscar por razón social, nombre de fantasía, alias, documento o email')
      .description('la agenda de clientes de esta computadora: listar, ver, agregar, editar y eliminar'),
  )
    .addHelpText('after', createClientsHelp())
    .action((text: string | undefined, _options: unknown, command: Command) => listClients(text, command));

  configureSpanishHelp(clientsCommand);

  const viewCommand = registerJsonOption(
    registerEnvironmentOptions(
      clientsCommand
        .command('ver')
        .argument('<cliente>', CLIENT_ARGUMENT)
        .description('la ficha de un cliente, con sus últimos comprobantes guardados en esta computadora'),
    ),
  ).action((ref: string, _options: unknown, command: Command) => viewClient(ref, command));

  configureSpanishHelp(viewCommand);

  const addCommand = registerJsonOption(
    registerEnvironmentOptions(
      registerClientDataOptions(
        clientsCommand
          .command('agregar')
          .description('guardar un cliente; con --cuit, completa desde el padrón lo que falte (en producción)'),
        'agregar',
      ),
    ),
  )
    .addHelpText('after', createClientsAddHelp())
    .action((options: OptionValues, command: Command) => addClientCommand(options, command));

  configureSpanishHelp(addCommand);

  addCommand.option('--sin-padron', 'no completar desde el padrón de ARCA');

  const editCommand = registerClientDataOptions(
    clientsCommand
      .command('editar')
      .argument('<cliente>', CLIENT_ARGUMENT)
      .description('cambiar solo los datos que pases; --sin-<dato> lo vacía'),
    'editar',
  ).option('--padron', 'volver a completar desde el padrón razón social, condición de IVA y domicilio');

  for (const field of CLEARABLE_CLIENT_FIELDS) {
    editCommand.option(`--sin-${clearFlagWord(field)}`, CLEAR_DESCRIPTIONS[field]);
  }

  for (const key of ALL_HABITUAL_KEYS) {
    editCommand.option(`--sin-${HABITUAL_FLAGS[key].slice(2)}`, `sacarle el valor habitual de ${HABITUAL_FLAGS[key]}`);
  }

  registerJsonOption(registerEnvironmentOptions(editCommand))
    .addHelpText('after', createClientsEditHelp())
    .action((ref: string, options: OptionValues, command: Command) => editClientCommand(ref, options, command));

  configureSpanishHelp(editCommand);

  const removeCommand = registerJsonOption(
    clientsCommand
      .command('eliminar')
      .argument('<cliente>', CLIENT_ARGUMENT)
      .description('eliminar un cliente: se vacían sus datos; lo emitido no cambia'),
  )
    .option('--confirmar', 'eliminar sin preguntar (sin terminal o con --json, hace falta)')
    .addHelpText('after', createClientsRemoveHelp())
    .action((ref: string, options: OptionValues, command: Command) => removeClientCommand(ref, options, command));

  configureSpanishHelp(removeCommand);
}
