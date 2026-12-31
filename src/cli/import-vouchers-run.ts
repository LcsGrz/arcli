import { AppError, InputValidationError } from '../lib/errors/app-error';
import { describeFileError } from '../lib/files/file-error';
import { toLocalDataAppError } from '../modules/local-data/local-data-app-errors';
import type { LocalDatabaseRef } from '../modules/local-data/local-data-status';
import { describeSideEffects } from '../modules/local-data/local-save.presenter';
import type { ReceivedVoucher } from '../modules/vouchers/received-store';
import { type ImportedFile, readVouchersFile } from '../modules/vouchers/voucher-import';
import { checkFileOwner, type FileOwner, type OwnerArca } from '../modules/vouchers/voucher-import.owner';
import type { ForeignVoucher, ImportOutcome } from '../modules/vouchers/voucher-import.plan';
import {
  caesOf,
  importCandidates,
  type ImportReport,
  importReport,
  recordsOf,
  repeatedIn,
} from '../modules/vouchers/voucher-import.report';
import type { SaveSideEffects, VoucherRecord } from '../modules/vouchers/voucher-record-store';
import { nodeLocalFiles } from '../services/files/local-files';

import type { CliLocalRuntime } from './arca-runtime';
import {
  foreignFileError,
  foreignReceivedError,
  importNotices,
  type ImportView,
  receivedImportNotices,
} from './import-vouchers-output';
import { openLocalReceivedVouchers, openLocalVoucherRecords } from './local-records';

/*
 * Lo que `arcli comprobantes importar` e "Importar de ARCA" del asistente (solo emitidos) hacen igual: leer el archivo, mirar lo
 * guardado sin escribir, comprobar de quién es y guardar todos o ninguno. Cómo se espera y cómo se le pregunta a ARCA
 * lo pone cada superficie.
 */

export const OWNER_CHECK_TEXT = 'Comprobando en ARCA de quién es el archivo...';

/** `path`, ya sin las comillas ni los escapes de lo arrastrado. */
export function readImportBytes(path: string): Uint8Array {
  try {
    return nodeLocalFiles.readBytes(path);
  } catch (error) {
    const described = describeFileError(error);

    throw described ? new InputValidationError(described.message, undefined, described.suggestion, error) : error;
  }
}

export const readImportFile = (path: string): ImportedFile => readVouchersFile(readImportBytes(path));

export interface ImportPorts {
  /** Lo que se sugiere sin mandar a escribir comandos. */
  readonly assistant?: boolean;
  /** Espera la consulta a ARCA de quién es el archivo. */
  readonly checkingOwner: (check: () => Promise<FileOwner>) => Promise<FileOwner>;
  /** La base está tomada por otro ARCLI: para cambiar el texto del spinner. */
  readonly onWaiting: () => void;
  /** Lo que se le pregunta a ARCA, en el servicio de un comprobante. */
  readonly openArca: (service: string) => OwnerArca;
  /** Espera un paso de la base. */
  readonly waiting: <T>(step: 'guardar' | 'leer', run: () => Promise<T>) => Promise<T>;
}

/** El error de la base al guardar: es una transacción, así que no quedó ninguno. */
function nothingSaved(error: unknown): unknown {
  return error instanceof AppError
    ? new AppError(error.message, {
        cause: error,
        code: error.code,
        details: error.details,
        suggestion: ['No se importó nada.', error.suggestion].filter(Boolean).join(' '),
      })
    : error;
}

/** Lo que cambia entre los emitidos y los recibidos: con qué base se compara y cómo se sabe de quién es el archivo. */
interface ImportSteps<R extends ForeignVoucher> {
  readonly database: LocalDatabaseRef;
  readonly importAll: () => Promise<{ readonly outcomes: readonly ImportOutcome[] } & SaveSideEffects>;
  /** Mira de quién es y da los avisos de cada reporte. Un archivo de otro CUIT es un error. */
  readonly noticesFor: (hasChanges: boolean) => Promise<(report: ImportReport<R>) => string[]>;
  readonly preview: () => Promise<readonly ImportOutcome[]>;
  readonly reportOf: (outcomes: readonly ImportOutcome[]) => ImportReport<R>;
}

interface ImportContext {
  readonly commandEnvironment?: 'produccion';
  readonly cuit: number;
  readonly ports: ImportPorts;
  readonly runtime: Pick<CliLocalRuntime, 'config' | 'environment'>;
}

function issuedSteps(
  { rows }: Extract<ImportedFile, { archivo: 'emitidos' }>,
  { commandEnvironment, cuit, ports, runtime: { config, environment } }: ImportContext,
): ImportSteps<VoucherRecord> {
  const candidates = importCandidates(rows);
  const repeated = repeatedIn(rows);
  const store = openLocalVoucherRecords({ config, cuit, environment }, { onWaiting: ports.onWaiting });

  return {
    database: { base: 'comprobantes', environment },
    importAll: () => store.importAll(candidates, repeated),
    noticesFor: async (hasChanges) => {
      // Con alguno ya guardado de este CUIT alcanza; si no, lo dice ARCA. Sin nada para guardar no hace falta saberlo.
      const known = !hasChanges || (await ports.waiting('leer', () => store.hasAnyCae(caesOf(rows))));
      // Con un CAEA, que ARCA no lo informe no dice de quién es.
      const comparable = recordsOf(rows).filter(({ cae }) => !repeated.has(cae));
      const owner: FileOwner = known
        ? { kind: 'propio' }
        : await ports.checkingOwner(() => checkFileOwner(comparable, ports.openArca));

      if (owner.kind === 'ajeno') {
        throw foreignFileError(owner, cuit, ports.assistant);
      }

      return (report) => importNotices(report, owner, { commandEnvironment, cuit });
    },
    preview: () => store.previewImport(candidates, repeated),
    reportOf: (outcomes) => importReport(rows, outcomes),
  };
}

function receivedSteps(
  { receptores, rows }: Extract<ImportedFile, { archivo: 'recibidos' }>,
  { cuit, ports, runtime: { config, environment } }: ImportContext,
): ImportSteps<ReceivedVoucher> {
  const foreign = receptores.find((receptor) => receptor !== String(cuit));

  // Antes de abrir la base: con una sola fila de otro no se importa nada.
  if (foreign !== undefined) {
    throw foreignReceivedError(foreign, cuit);
  }

  const vouchers = recordsOf(rows);
  const store = openLocalReceivedVouchers({ config, cuit, environment }, ports.onWaiting);

  return {
    database: { base: 'recibidos', environment },
    importAll: () => store.importAll(vouchers),
    noticesFor: async (hasChanges) => (report) =>
      receivedImportNotices(report, { cuit, unowned: hasChanges && receptores.length === 0 }),
    preview: () => store.previewImport(vouchers),
    // Lo recibido no va en el Libro IVA de ventas.
    reportOf: (outcomes) => ({ ...importReport(rows, outcomes), libroIva: false }),
  };
}

/** La vista previa, sin guardar nada, y con qué guardar. Un archivo de otro CUIT es un error. */
export async function planImport(
  runtime: ImportContext['runtime'],
  cuit: number,
  file: ImportedFile,
  ports: ImportPorts,
) {
  const { config, environment } = runtime;
  // Los comandos sugeridos llevan el entorno solo si no es el de la config.
  const commandEnvironment =
    config.entornoPorDefecto === environment || environment !== 'produccion' ? undefined : environment;
  const context: ImportContext = { commandEnvironment, cuit, ports, runtime };

  return file.archivo === 'recibidos'
    ? planSteps(file.archivo, receivedSteps(file, context), context)
    : planSteps(file.archivo, issuedSteps(file, context), context);
}

async function planSteps<R extends ForeignVoucher>(
  archivo: ImportedFile['archivo'],
  { database, importAll, noticesFor, preview, reportOf }: ImportSteps<R>,
  { commandEnvironment, cuit, ports }: ImportContext,
) {
  const usingStore = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      throw toLocalDataAppError(error, 'read', database);
    }
  };
  const planned = reportOf(await usingStore(() => ports.waiting('leer', preview)));
  const hasChanges = planned.nuevos + planned.completados > 0;
  const avisosOf = await usingStore(() => noticesFor(hasChanges));
  const view = (report: ImportReport<R>, stage: ImportView['stage']): ImportView => ({
    archivo,
    avisos: avisosOf(report),
    commandEnvironment,
    cuit,
    report,
    stage,
  });

  return {
    hasChanges,
    planned,
    preview: view(planned, hasChanges ? 'vista' : 'sin-cambios'),
    save: async () => {
      const { outcomes, ...effects } = await usingStore(() => ports.waiting('guardar', importAll)).catch(
        (error: unknown) => {
          throw nothingSaved(error);
        },
      );

      // Con lo que se guardó, no con la vista previa: otro ARCLI pudo guardar en el medio.
      return {
        notices: describeSideEffects(effects, database).map((text) => ({ text })),
        result: view(reportOf(outcomes), 'importado'),
      };
    },
  };
}
