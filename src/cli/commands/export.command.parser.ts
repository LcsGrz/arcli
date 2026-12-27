import type { Command } from 'commander';

import type { Clock } from '../../lib/time/clock';
import { isEnvironmentError } from '../../modules/billing/voucher-review';
import { EXPORT_VOUCHER_KIND, type ExportVoucherKind } from '../../modules/catalog/export-kinds';
import type { StoredClient } from '../../modules/clients/client-store';
import {
  assertNotWithSavedClient,
  isSaveClientRequested,
  resolveSaveClientRequest,
} from '../../modules/clients/client-to-save';
import {
  type ExportFlags,
  type ExportInputOptions,
  type ExportInputPlan,
  resolveExportInput,
} from '../../modules/export/export.input';
import { type ExportJsonInput, readExportJsonInput } from '../../modules/export/export.json-input';
import { lookupExportSavedClient } from '../../modules/export/export.saved-client';
import type { StoredItem } from '../../modules/items/item-store';
import { lookupSavedItems } from '../../modules/items/saved-items';
import { readJsonFile } from '../../services/files/read-json-file';
import { systemClock } from '../../services/time/system-clock';
import { assertSpreadsheetApplies } from '../billing-file';

import { readExportFlags } from './export.command.flags';

/** Lo guardado que se lee solo si hace falta (`savedClientsAccess`): los clientes, para guardar uno, y los ítems. */
interface SavedSources {
  readonly items?: () => Promise<readonly StoredItem[]>;
  readonly list?: () => Promise<readonly StoredClient[]>;
}

type SavedForExport = Pick<ExportInputOptions, 'clientsForSaving' | 'savedClient' | 'savedItems'>;

type ExportPlanOptions = Pick<ExportInputOptions, 'defaultEmit' | 'emitterCuit' | 'voucherKind'>;

/** El JSON de `--cargar` sin validar; `undefined` es que no hay archivo. */
function readExportSource(command: Command): unknown {
  const { cargar } = command.optsWithGlobals<Record<string, unknown>>();

  if (typeof cargar !== 'string' || !cargar) {
    return undefined;
  }

  assertSpreadsheetApplies(cargar, 'fe');

  return readJsonFile<unknown>(cargar);
}

/** Lo escrito: los flags y lo de `--cargar`, ya validado. */
type ExportRead = Pick<ExportInputOptions, 'file'> & { readonly flags: ExportFlags };

function readExportCommand(command: Command, voucherKind: ExportVoucherKind = EXPORT_VOUCHER_KIND): ExportRead {
  const source = readExportSource(command);
  const file: ExportJsonInput | undefined = source === undefined ? undefined : readExportJsonInput(source);

  return { file, flags: readExportFlags(command, voucherKind) };
}

function planOf(
  read: ExportRead,
  { defaultEmit, emitterCuit, voucherKind = EXPORT_VOUCHER_KIND }: ExportPlanOptions,
  clock: Clock,
  saved: SavedForExport = {},
): ExportInputPlan {
  return resolveExportInput({
    ...saved,
    defaultEmit,
    emitterCuit,
    file: read.file,
    flags: read.flags,
    now: clock.now(),
    voucherKind,
  });
}

/**
 * Lee los flags y el archivo de `--cargar`; la mezcla con la config y las reglas son de `resolveExportInput`. Sin la
 * base de clientes, `--cliente` es el nombre del receptor (deprecado); para buscarlo, `loadExportCommandPlan`.
 *
 * @internal Exportado para los tests: el comando usa `loadExportCommandPlan`.
 */
export function parseExportCommandPlan(
  command: Command,
  options: ExportPlanOptions = {},
  clock: Clock = systemClock,
): ExportInputPlan {
  return planOf(readExportCommand(command, options.voucherKind), options, clock);
}

/** El cliente guardado de `--cliente`, los que ya hay para `--guardar-cliente` y los ítems, si se nombra alguno. */
async function savedOf(
  read: ExportRead,
  find: (ref: string) => Promise<StoredClient>,
  { items, list }: SavedSources,
): Promise<SavedForExport> {
  const request = resolveSaveClientRequest({ file: read.file?.guardarCliente, flag: read.flags.guardarCliente });

  // Con `--cliente` (o la clave `cliente`), guardar el receptor es un error de entrada, sea o no un cliente guardado:
  // antes de buscarlo (H3).
  if (request) {
    assertNotWithSavedClient({
      cliente: read.flags.cliente ?? read.file?.cliente,
      from: request.from,
      guardarCliente: true,
    });
  }

  const requested = isSaveClientRequested(read.flags.guardarCliente, read.file);
  // Antes que `--cliente`: con la base ilegible, `--cliente` sería un nombre; al guardar, es el error (P2).
  const clientsForSaving = list && requested ? await list() : undefined;
  const savedClient = await lookupExportSavedClient({ file: read.file, find, flags: read.flags });

  const savedItems = await lookupSavedItems({ flags: read.flags, list: items, source: read.file });

  return { clientsForSaving, savedClient, savedItems };
}

/**
 * Como `parseExportCommandPlan`, buscando antes si `--cliente` (o la clave `cliente`) es un cliente guardado
 * (CLIENTES-1 PR 3). Sin `cliente`, no llama a `find`. Con `--guardar-cliente` (o la clave `guardarCliente`,
 * CLIENTES-1 PR 5) y `list`, lee los guardados: el alias de otro y la base que no se puede leer cortan antes de ARCA.
 */
export async function loadExportCommandPlan(
  command: Command,
  options: ExportPlanOptions,
  find: (ref: string) => Promise<StoredClient>,
  sources: SavedSources = {},
  clock: Clock = systemClock,
): Promise<ExportInputPlan> {
  return loadExportSourcePlan(readExportCommand(command, options.voucherKind), options, find, sources, clock);
}

/** Lo de `loadExportCommandPlan` con los flags y el JSON ya leídos, como `loadBillingSourcePlan`. */
export async function loadExportSourcePlan(
  read: ExportRead,
  options: ExportPlanOptions,
  find: (ref: string) => Promise<StoredClient>,
  sources: SavedSources,
  clock: Clock,
): Promise<ExportInputPlan> {
  return planOf(read, options, clock, await savedOf(read, find, sources));
}

/** El plan de `--revisar`, o el error del comprobante, que la revisión muestra con el índice 1. */
export type ExportReviewPlan = { readonly error: unknown } | { readonly plan: ExportInputPlan };

/**
 * Como `loadExportCommandPlan`, para `--revisar`: lo que falla en el comprobante (las claves del JSON, las reglas de la
 * E) vuelve como dato, como el error de un item de un lote de A, B o C. Lo que no es del comprobante corta como
 * siempre: el archivo que no se puede leer, un array (la E no acepta lotes), un flag inválido, "cliente" con
 * "guardarCliente" y lo del entorno (`isEnvironmentError`).
 */
export async function loadExportReviewPlan(
  command: Command,
  options: ExportPlanOptions,
  find: (ref: string) => Promise<StoredClient>,
  sources: SavedSources = {},
  clock: Clock = systemClock,
): Promise<ExportReviewPlan> {
  const source = readExportSource(command);

  if (Array.isArray(source)) {
    // Tira el error de siempre: la E no acepta lotes.
    readExportJsonInput(source);
  }

  let file: ExportJsonInput | undefined;

  try {
    file = source === undefined ? undefined : readExportJsonInput(source);
  } catch (error) {
    return { error };
  }

  const read = { file, flags: readExportFlags(command, options.voucherKind ?? EXPORT_VOUCHER_KIND) };
  // Como en A, B y C, cortan con su error: "cliente" con "guardarCliente" y la base de clientes que no se puede leer.
  const saved = await savedOf(read, find, sources);

  try {
    return { plan: planOf(read, options, clock, saved) };
  } catch (error) {
    if (isEnvironmentError(error)) {
      throw error;
    }

    return { error };
  }
}
