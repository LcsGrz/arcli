import { AppError, InputValidationError } from '../lib/errors/app-error';
import { describeFileError } from '../lib/files/file-error';
import { toLocalDataAppError } from '../modules/local-data/local-data-app-errors';
import { readIssuedVouchersFile } from '../modules/vouchers/voucher-import';
import { checkFileOwner, type FileOwner, type OwnerArca } from '../modules/vouchers/voucher-import.owner';
import {
  caesOf,
  importableRows,
  importCandidates,
  type ImportReport,
  importReport,
  recordsOf,
  repeatedIn,
} from '../modules/vouchers/voucher-import.report';
import { nodeLocalFiles } from '../services/files/local-files';

import type { CliLocalRuntime } from './arca-runtime';
import { foreignFileError, importNotices, type ImportView } from './import-vouchers-output';
import { openLocalVoucherRecords } from './local-records';

/*
 * Lo que `arcli comprobantes importar` e "Importar de ARCA" del asistente hacen igual: leer el archivo, mirar lo
 * guardado sin escribir, comprobar de quién es y guardar todos o ninguno. Cómo se espera y cómo se le pregunta a ARCA
 * lo pone cada superficie.
 */

export const OWNER_CHECK_TEXT = 'Comprobando en ARCA de quién es el archivo...';

/** `path`, ya sin las comillas ni los escapes de lo arrastrado. */
export function readImportFile(path: string): ReturnType<typeof readIssuedVouchersFile> {
  try {
    return readIssuedVouchersFile(nodeLocalFiles.readBytes(path));
  } catch (error) {
    const described = describeFileError(error);

    throw described ? new InputValidationError(described.message, undefined, described.suggestion, error) : error;
  }
}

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

/** La vista previa, sin guardar nada, y con qué guardar. Un archivo de otro CUIT es un error. */
export async function planImport(
  runtime: Pick<CliLocalRuntime, 'config' | 'environment'>,
  cuit: number,
  rows: ReturnType<typeof readImportFile>,
  ports: ImportPorts,
) {
  const { config, environment } = runtime;
  const records = recordsOf(importableRows(rows));
  const candidates = importCandidates(rows);
  const repeated = repeatedIn(rows);
  const store = openLocalVoucherRecords({ config, cuit, environment }, { onWaiting: ports.onWaiting });
  const usingStore = <T>(step: 'guardar' | 'leer', run: () => Promise<T>): Promise<T> =>
    ports.waiting(step, async () => {
      try {
        return await run();
      } catch (error) {
        throw toLocalDataAppError(error, 'read', { base: 'comprobantes', environment });
      }
    });
  const planned = importReport(rows, await usingStore('leer', () => store.previewImport(candidates, repeated)));
  const hasChanges = planned.nuevos + planned.completados > 0;
  // Con alguno ya guardado de este CUIT alcanza; si no, lo dice ARCA. Sin nada para guardar no hace falta saberlo.
  const known = !hasChanges || (await usingStore('leer', () => store.hasAnyCae(caesOf(rows))));
  // Con un CAEA, que ARCA no lo informe no dice de quién es.
  const comparable = records.filter(({ cae }) => !repeated.has(cae));
  const owner: FileOwner = known
    ? { kind: 'propio' }
    : await ports.checkingOwner(() => checkFileOwner(comparable, ports.openArca));

  if (owner.kind === 'ajeno') {
    throw foreignFileError(owner, cuit, ports.assistant);
  }

  // Los comandos sugeridos llevan el entorno solo si no es el de la config.
  const commandEnvironment =
    config.entornoPorDefecto === environment || environment !== 'produccion' ? undefined : environment;
  const view = (report: ImportReport, stage: ImportView['stage']): ImportView => ({
    avisos: importNotices(report, owner, { commandEnvironment, cuit }),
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
      const { outcomes, ...effects } = await usingStore('guardar', () => store.importAll(candidates, repeated)).catch(
        (error: unknown) => {
          throw nothingSaved(error);
        },
      );

      // Con lo que se guardó, no con la vista previa: otro ARCLI pudo guardar en el medio.
      return { effects, result: view(importReport(rows, outcomes), 'importado') };
    },
  };
}
