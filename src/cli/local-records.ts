import { randomUUID } from 'node:crypto';

import { type ArcliConfig, type ArcliEnvironment, areBackupsEnabled } from '../modules/config/config.schemas';
import {
  describeLocalSave,
  describeLocalSaves,
  describeLostPendings,
  type LocalSaveNotice,
  type LocalSaveSubject,
} from '../modules/local-data/local-save.presenter';
import type { PendingStore } from '../modules/pending/pending-store';
import type { ReceivedVoucherStore } from '../modules/vouchers/received-store';
import type { VoucherImportStore, VoucherRecordStore } from '../modules/vouchers/voucher-record-store';
import { openSqlitePendingStore, openSqliteReceivedStore, openSqliteVoucherRecordStore } from '../services/data';
import { systemClock } from '../services/time/system-clock';
import { attentionNoticesPanel, writeTerminalError } from '../ui';

import { outputState, settleOutput } from './closed-output';
import { dataDirectory } from './data-directory';
import { CLI_VERSION } from './version';

/*
 * LIBRO-1 (diseño 2.1.2 y 2.6): la base de comprobantes de esta computadora para los cuatro lugares que emiten
 * (comandos y asistente, A/B/C y la E), y los avisos de lo que pasó al guardar. Una sola fábrica: así las cuatro
 * superficies guardan igual por construcción.
 */

/** El texto del spinner mientras se espera a la base. */
export const LOCAL_RECORDS_WAITING_TEXT =
  'Guardando en esta computadora: la base la está usando otro ARCLI (esperamos hasta 35 s)...';

/** El de `consultar` y `ultimos`, que esperan a la base al leer o al guardar. */
export const LOCAL_RECORDS_BUSY_TEXT =
  'Esperando la base de esta computadora: la está usando otro ARCLI (hasta unos 35 s)...';

export interface LocalRecordsOptions {
  /**
   * La base está tomada por otro proceso y se va a volver a intentar: para cambiar el texto del spinner. Llega después
   * del primer intento, que puede bloquear el proceso hasta 5 s (ARQ-31): antes no hay cómo avisar.
   */
  readonly onWaiting?: () => void;
  /** Cada intento con la base tomada bloquea a lo sumo unos 50 ms, no 5 s: para guardar con una lista en pantalla. */
  readonly responsive?: boolean;
  /** Un solo intento: si la base sigue tomada, `locked` enseguida (la página siguiente a una que ya dio `locked`). */
  readonly singleAttempt?: boolean;
}

/**
 * La base de comprobantes del CUIT y el entorno de `runtime`, en `datos/` de la carpeta de datos, con las copias
 * diarias según la clave `copias`. No abre nada hasta la primera operación.
 */
export function openLocalVoucherRecords(
  runtime: {
    readonly config: Pick<ArcliConfig, 'copias'>;
    readonly cuit: number;
    readonly environment: ArcliEnvironment;
  },
  options: LocalRecordsOptions = {},
): VoucherImportStore & VoucherRecordStore {
  return openSqliteVoucherRecordStore({
    backups: { enabled: areBackupsEnabled(runtime.config) },
    clock: systemClock,
    cuit: String(runtime.cuit),
    dataDirectory: dataDirectory(),
    environment: runtime.environment,
    onWaiting: options.onWaiting,
    responsive: options.responsive,
    singleAttempt: options.singleAttempt,
    version: CLI_VERSION,
  });
}

/** Los comprobantes recibidos del CUIT y el entorno de `runtime`, en su propia base. */
export function openLocalReceivedVouchers(
  runtime: Parameters<typeof openLocalVoucherRecords>[0],
  onWaiting: () => void,
): ReceivedVoucherStore {
  return openSqliteReceivedStore({
    backups: { enabled: areBackupsEnabled(runtime.config) },
    clock: systemClock,
    cuit: String(runtime.cuit),
    dataDirectory: dataDirectory(),
    environment: runtime.environment,
    onWaiting,
    version: CLI_VERSION,
  });
}

export interface LocalPendings {
  /**
   * Vacía los datos de los resueltos hace 30 días (`PendingStore.emptyClosed`), después de emitir. Es limpieza: un solo
   * intento, sin esperar a otro ARCLI, y si falla no se dice nada: queda para la próxima.
   */
  readonly cleanUp: () => Promise<void>;
  readonly store: PendingStore;
  /** Los avisos de `writeNotices`, para decirlos de otra forma: ya no los escribe. */
  readonly takeNotices: () => readonly LocalSaveNotice[];
  /** Si la base estaba dañada y se empezó otra vacía, lo avisa en stderr (después del JSON). Sin nada que avisar, nada. */
  readonly writeNotices: () => Promise<void>;
}

/**
 * La cola de pendientes del CUIT y el entorno de `runtime`, para los cinco lugares que emiten: cada comprobante se
 * guarda ahí antes de mandarlo. No abre nada hasta el primero. Con la base tomada espera `PENDING_BUSY_TIMEOUT_MS` en total, y un Ctrl+C la corta.
 */
export function openLocalPendings(
  runtime: { readonly cuit: number; readonly environment: ArcliEnvironment },
  options: Pick<LocalRecordsOptions, 'singleAttempt'> = {},
): LocalPendings {
  const notices: LocalSaveNotice[] = [];
  const open = (singleAttempt = options.singleAttempt) =>
    openSqlitePendingStore({
      clock: systemClock,
      cuit: String(runtime.cuit),
      dataDirectory: dataDirectory(),
      environment: runtime.environment,
      onRecovered: (recovered) => notices.push(describeLostPendings(recovered)),
      onTablesRestored: () => notices.push(describeLostPendings()),
      responsive: true,
      singleAttempt,
      version: CLI_VERSION,
    });

  return {
    async cleanUp() {
      await open(true)
        .emptyClosed()
        .catch(() => undefined);
    },
    store: open(),
    takeNotices: () => notices.splice(0),
    writeNotices: () => writeLocalDataNoticesAfterJson(notices.splice(0)),
  };
}

/** El `lote_id` de un `--cargar` con un array: uno por corrida, el mismo para todos. Uno suelto va sin lote. */
export function batchIdFor(isBatch: boolean): string | undefined {
  return isBatch ? randomUUID() : undefined;
}

/** El resultado con los avisos del guardado en sus `avisos`, para el `--json`. Sin nada que avisar, el mismo. */
export function withLocalSaveWarnings<R extends { readonly warnings?: readonly string[] }>(
  result: R,
  subject: LocalSaveSubject | undefined,
): R {
  const notices = subject ? describeLocalSave(subject) : [];

  return notices.length === 0 ? result : { ...result, warnings: [...(result.warnings ?? []), ...notices] };
}

/**
 * Los avisos del guardado de una corrida, en un panel de atención en stderr, después del comprobante: también con
 * `--json`, que deja stdout para el JSON. Sin nada que avisar, no escribe nada.
 */
export function writeLocalSaveNotices(subjects: ReadonlyArray<LocalSaveSubject | undefined>): void {
  writeLocalDataNotices(describeLocalSaves(subjects.filter((subject) => subject !== undefined)));
}

/**
 * Como `writeLocalSaveNotices`, después del JSON de stdout: si escribirlo falló, no se escribe nada, así stderr queda
 * solo con el JSON de `OUTPUT_WRITE_ERROR`, que sí se puede leer.
 */
export async function writeLocalSaveNoticesAfterJson(
  subjects: ReadonlyArray<LocalSaveSubject | undefined>,
): Promise<void> {
  await writeLocalDataNoticesAfterJson(describeLocalSaves(subjects.filter((subject) => subject !== undefined)));
}

/** `writeLocalDataNotices` después del JSON de stdout: si escribirlo falló, nada. */
export async function writeLocalDataNoticesAfterJson(notices: readonly LocalSaveNotice[]): Promise<void> {
  if (notices.length === 0) {
    return;
  }

  await settleOutput('stdout');

  if (!outputState.failures.has('stdout')) {
    writeLocalDataNotices(notices);
  }
}

/** Los avisos de la base en un panel de atención en stderr (también con `--json`). Sin avisos, nada. */
export function writeLocalDataNotices(notices: readonly LocalSaveNotice[]): void {
  if (notices.length === 0) {
    return;
  }

  try {
    writeTerminalError(() => attentionNoticesPanel('Datos locales', notices));
  } catch {
    // El comprobante ya se mostró: un aviso que no se pudo escribir no cambia la emisión ni la consulta.
  }
}
