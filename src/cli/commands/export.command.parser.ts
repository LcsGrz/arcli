import type { Command } from 'commander';

import type { Clock } from '../../lib/time/clock';
import type { StoredClient } from '../../modules/clients/client-store';
import {
  assertNotWithSavedClient,
  isSaveClientRequested,
  resolveSaveClientRequest,
} from '../../modules/clients/client-to-save';
import { type ExportInputOptions, type ExportInputPlan, resolveExportInput } from '../../modules/export/export.input';
import { type ExportJsonInput, readExportJsonInput } from '../../modules/export/export.json-input';
import { EXPORT_VOUCHER_KIND } from '../../modules/export/export.kinds';
import { type ExportSavedClient, lookupExportSavedClient } from '../../modules/export/export.saved-client';
import { readJsonFile } from '../../services/files/read-json-file';
import { systemClock } from '../../services/time/system-clock';

import { readExportFlags } from './export.command.flags';

type ExportPlanOptions = Pick<ExportInputOptions, 'defaultEmit' | 'emitterCuit' | 'voucherKind'>;

function readExportCommand(command: Command, voucherKind: ExportInputOptions['voucherKind'] = EXPORT_VOUCHER_KIND) {
  const { cargar } = command.optsWithGlobals<Record<string, unknown>>();
  const file: ExportJsonInput | undefined =
    typeof cargar === 'string' && cargar ? readExportJsonInput(readJsonFile<unknown>(cargar)) : undefined;

  return { file, flags: readExportFlags(command, voucherKind) };
}

function planOf(
  read: ReturnType<typeof readExportCommand>,
  { defaultEmit, emitterCuit, voucherKind = EXPORT_VOUCHER_KIND }: ExportPlanOptions,
  clock: Clock,
  savedClient: ExportSavedClient | undefined,
  clientsForSaving?: readonly StoredClient[],
): ExportInputPlan {
  return resolveExportInput({
    clientsForSaving,
    defaultEmit,
    emitterCuit,
    file: read.file,
    flags: read.flags,
    now: clock.now(),
    savedClient,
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
  return planOf(readExportCommand(command, options.voucherKind), options, clock, undefined);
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
  list?: () => Promise<readonly StoredClient[]>,
  clock: Clock = systemClock,
): Promise<ExportInputPlan> {
  const read = readExportCommand(command, options.voucherKind);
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

  return planOf(read, options, clock, savedClient, clientsForSaving);
}
