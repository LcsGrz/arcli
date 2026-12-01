import { randomUUID } from 'node:crypto';

import { type ArcliConfig, type ArcliEnvironment, areBackupsEnabled } from '../modules/config/config.schemas';
import {
  describeLocalSave,
  describeLocalSaves,
  type LocalSaveSubject,
} from '../modules/local-data/local-save.presenter';
import type { VoucherRecordStore } from '../modules/vouchers/voucher-record-store';
import { openSqliteVoucherRecordStore } from '../services/data';
import { systemClock } from '../services/time/system-clock';
import { attentionPanel, uiSymbol, writeTerminalError } from '../ui';

import { dataDirectory } from './data-directory';
import { CLI_VERSION } from './version';

/*
 * LIBRO-1 (diseño 2.1.2 y 2.6): la base de comprobantes de esta computadora para los cuatro lugares que emiten
 * (comandos y asistente, A/B/C y la E), y los avisos de lo que pasó al guardar. Una sola fábrica: así las cuatro
 * superficies guardan igual por construcción.
 */

/** Lo que tarda una operación antes de avisar que se espera a la base (ARQ-31: hasta unos 35 s si está tomada). */
const SLOW_LOCAL_RECORD_MS = 1000;

/** El texto del spinner mientras se espera a la base. */
export const LOCAL_RECORDS_WAITING_TEXT =
  'Guardando en esta computadora: la base la está usando otro ARCLI (esperamos hasta 35 s)...';

export interface LocalRecordsOptions {
  /** Una operación tarda más de `SLOW_LOCAL_RECORD_MS`: para cambiar el texto del spinner. */
  readonly onWaiting?: () => void;
}

/** Corre `operation` y, si tarda más de `SLOW_LOCAL_RECORD_MS`, llama a `onWaiting` una vez. */
async function noticingWait<T>(operation: () => Promise<T>, onWaiting: (() => void) | undefined): Promise<T> {
  const timer = onWaiting
    ? setTimeout(() => {
        try {
          onWaiting();
        } catch {
          // Un error del aviso no corta el guardado.
        }
      }, SLOW_LOCAL_RECORD_MS)
    : undefined;

  timer?.unref();

  try {
    return await operation();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * La base de comprobantes del CUIT y el entorno de `runtime`, en `datos/` de la carpeta de datos, con las copias
 * diarias según la clave `copias`. No abre nada hasta la primera operación. Si una tarda, `onWaiting`.
 */
export function openLocalVoucherRecords(
  runtime: {
    readonly config: Pick<ArcliConfig, 'copias'>;
    readonly cuit: number;
    readonly environment: ArcliEnvironment;
  },
  options: LocalRecordsOptions = {},
): VoucherRecordStore {
  const store = openSqliteVoucherRecordStore({
    backups: { enabled: areBackupsEnabled(runtime.config) },
    clock: systemClock,
    cuit: String(runtime.cuit),
    dataDirectory: dataDirectory(),
    environment: runtime.environment,
    version: CLI_VERSION,
  });
  const { onWaiting } = options;

  return {
    findByCae: (cae) => noticingWait(() => store.findByCae(cae), onWaiting),
    findByNumber: (number) => noticingWait(() => store.findByNumber(number), onWaiting),
    findByNumbers: (tipo, puntoVenta, numeros) =>
      noticingWait(() => store.findByNumbers(tipo, puntoVenta, numeros), onWaiting),
    recordLastNumber: (tipo, puntoVenta, numero) =>
      noticingWait(() => store.recordLastNumber(tipo, puntoVenta, numero), onWaiting),
    save: (record) => noticingWait(() => store.save(record), onWaiting),
    saveAll: (records) => noticingWait(() => store.saveAll(records), onWaiting),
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
  const notices = describeLocalSaves(subjects.filter((subject) => subject !== undefined));

  if (notices.length === 0) {
    return;
  }

  const content = notices
    .map(({ items = [], text }) => [text, ...items.map((item) => `${uiSymbol('bullet')} ${item}`)].join('\n'))
    .join('\n\n');

  try {
    writeTerminalError(() => attentionPanel('Datos locales', content));
  } catch {
    // El comprobante ya se mostro: un aviso que no se pudo escribir no cambia la emision.
  }
}
