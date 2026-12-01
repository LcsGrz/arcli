import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';

import { BillingService } from '../../../modules/billing/billing.service';
import { arcliConfigSchema, type ArcliEnvironment } from '../../../modules/config/config.schemas';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import type { IssuedVoucher, VoucherHistoryGateway } from '../../../modules/vouchers/voucher-history';
import { originsLegend } from '../../../modules/vouchers/voucher-history.presenter';
import type { VoucherOrigin } from '../../../modules/vouchers/voucher-lookup';
import {
  recordFromExportIssuedVoucher,
  recordFromIssuedVoucher,
} from '../../../modules/vouchers/voucher-record.mapping';
import type { StoredVoucherRecord, VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';
import type * as DataModule from '../../../services/data';
import type { SqliteVoucherRecordStoreOptions } from '../../../services/data';
import { systemClock } from '../../../services/time/system-clock';
import { memoryVoucherRecordStore, storedRecord } from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import type { InteractiveSession } from '../session';

/*
 * LIBRO-1 PR 3b en el asistente (docs/backlog/diseno-libro-1-3b.md): lo común de los tests de "el asistente mira
 * primero lo guardado". La base es falsa: el test pone `localData.store` y la fábrica del CLI (`openLocalVoucherRecords`,
 * la misma de los comandos y de PR 2) la abre en lugar de SQLite, con las opciones que arma (`onWaiting`). Cada archivo
 * lo conecta con
 *
 *   vi.mock('../../../services/data', async (original) =>
 *     (await import('./local-first.fixture')).withLocalData(await original()),
 *   );
 *
 * Se supone que el asistente abre la base con esa fábrica, como al emitir. Si la implementación la pasa en la sesión
 * (`InteractiveSession`), `createLocalFirstSession` tiene que armarla con `localData.store`.
 */

/** La base que abre la fábrica en este test, y las opciones con que la abrió la última vez. */
export const localData: {
  options?: SqliteVoucherRecordStoreOptions;
  store?: (options: SqliteVoucherRecordStoreOptions) => VoucherRecordStore;
} = {};

/** `services/data` con la base de `localData`; sin una, una vacía en memoria (nunca SQLite). */
export function withLocalData(actual: typeof DataModule): typeof DataModule {
  return {
    ...actual,
    openSqliteVoucherRecordStore: (options) => {
      localData.options = options;

      return localData.store?.(options) ?? memoryVoucherRecordStore();
    },
  };
}

/** El emisor de prueba: un CUIT ficticio. */
export const CUIT = 20111111112;

/** Cuándo se guardó lo de la base, y cómo lo dice el pie del detalle. */
export const SAVED_AT = '2026-11-18T15:00:00.000Z';
export const SAVED_LEGEND = 'Guardado en esta computadora el 18/11/2026';

/** Una Factura C (u otro tipo de A/B/C) como la da ARCA, con CAE: se guarda. */
export const issuedInvoice = (number: number, overrides: Partial<IssuedVoucher> = {}): IssuedVoucher => ({
  cae: `7600000000${String(number).padStart(4, '0')}`,
  concept: 2,
  date: '20261105',
  documentNumber: 0,
  documentTypeCode: 99,
  emissionType: 'CAE',
  ivaAmount: 0,
  netAmount: 100 * number,
  number,
  result: 'A',
  total: 100 * number,
  ...overrides,
});

/** Lo guardado de un comprobante de A/B/C que trajo ARCA (por defecto, Factura C del punto de venta 3). */
export function storedInvoice(voucher: IssuedVoucher, scope = { puntoVenta: 3, tipo: 11 }): StoredVoucherRecord {
  return storedRecord(recordFromIssuedVoucher(voucher, scope), SAVED_AT);
}

/** Lo guardado de un comprobante E que trajo ARCA, en su tipo y punto de venta. */
export function storedExportVoucher(voucher: ExportIssuedVoucher): StoredVoucherRecord {
  return storedRecord(
    recordFromExportIssuedVoucher(voucher, { puntoVenta: voucher.pointOfSale, tipo: voucher.arcaType }),
    SAVED_AT,
  );
}

/** ARCA de A/B/C con esos comprobantes: el último es el mayor y cada uno se pide por número. */
export function arcaHistory(vouchers: readonly IssuedVoucher[]) {
  return {
    getLastNumber: vi.fn(async () => vouchers.reduce((max, voucher) => Math.max(max, voucher.number), 0)),
    getVoucher: vi.fn(async (number: number) => vouchers.find((voucher) => voucher.number === number)),
  } satisfies VoucherHistoryGateway;
}

/** Una sesión del asistente en ese entorno, con el punto de venta en la config. */
export function createLocalFirstSession(
  environment: ArcliEnvironment,
  historyGateway: VoucherHistoryGateway,
  options: { readonly config?: Record<string, unknown>; readonly pointOfSale?: number } = {},
): InteractiveSession {
  const pointOfSale = options.pointOfSale ?? 3;

  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(async () => 15), getQuotation: vi.fn() },
    historyGateway,
    runtime: {
      certificateNotices: [],
      config: arcliConfigSchema.parse({
        consultarPadron: false,
        cuit: String(CUIT),
        pdf: 'nunca',
        puntoVentaPorDefecto: pointOfSale,
        verificarFce: false,
        ...options.config,
      }),
      context: { cuit: CUIT },
      cuit: CUIT,
      environment,
      outputJson: false,
      outputRaw: false,
      pointOfSale,
    } as unknown as CliArcaRuntime,
    service: new BillingService({ clock: systemClock }),
  };
}

/** La leyenda de `ultimos` para tantos de la base y tantos de ARCA, como la arma el presenter. */
export function legendFor(local: number, arca: number): string {
  const origins: VoucherOrigin[] = [
    ...Array.from({ length: local }, () => ({ kind: 'local', savedAt: SAVED_AT }) as const),
    ...Array.from({ length: arca }, () => ({ kind: 'arca' }) as const),
  ];

  return stripAnsi(originsLegend(origins).join('\n'));
}

/** Lo que dice cualquier leyenda de orígenes, para ver que no está. */
export const ANY_LEGEND = /De esta computadora: \d+/;

/** Todos los textos de una llamada a un prompt (opciones, separadores, descripciones y opciones aparte), sin color. */
export function textsOf(value: unknown): string[] {
  if (typeof value === 'string') {
    return [stripAnsi(value)];
  }

  if (Array.isArray(value)) {
    return value.flatMap(textsOf);
  }

  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(textsOf);
  }

  return [];
}

/** Lo escrito en stdout y stderr desde que empezó el test, sin color, sin bordes y con un espacio entre palabras. */
export function useTerminalCapture(): { readonly text: () => string } {
  let output = '';
  let directory = '';

  beforeEach(() => {
    output = '';
    // Nada del test llega a la carpeta de datos de verdad, aunque algo abriera la base sin la fábrica.
    directory = mkdtempSync(join(tmpdir(), 'arcli-asistente-local-'));
    vi.stubEnv('ARCLI_CONFIG_DIR', directory);

    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation((chunk) => {
        output += String(chunk);

        return true;
      });
    }
  });

  afterEach(() => {
    localData.options = undefined;
    localData.store = undefined;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(directory, { force: true, recursive: true });
  });

  // Un aviso largo se parte en varias líneas del panel: se lee como una sola.
  return { text: () => stripAnsi(output).replace(/[│┃║╏╎┊▎\s]+/g, ' ') };
}
