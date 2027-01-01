import { AppError } from '../../../lib/errors/app-error';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { BUNDLED_MONOTRIBUTO_TABLE } from '../../monotributo/monotributo.bundled';
import { storedExportRecord, storedRecord } from '../../vat-book/__tests__/fixtures/vat-book-records';
import type { LastNumber, StoredVoucherRecord, VoucherRecord } from '../../vouchers/voucher-record-store';
import type { VoucherSeries } from '../../vouchers/voucher-series';
import { buildBilledSummary } from '../billed-summary';
import { serializeSummary } from '../billed-summary.presenter';
import type { BilledSummary, BilledSummaryInput, SummaryArca } from '../billed-summary.types';

/** Lo común de los tests del resumen: una base en memoria, un ARCA que contesta desde lo que tiene y el 23/12/2026. */

export const NOW = new Date('2026-12-23T15:00:00Z');
const OWNER = { cuit: 20111111112, environment: 'produccion' } as const;

let cae = 0;

/** Una C del punto de venta 3 por $ 100.000, en pesos. */
export const voucherC = (numero: number, fecha: string, overrides: Partial<VoucherRecord> = {}): StoredVoucherRecord =>
  storedRecord({
    alicuotasIva: [],
    cae: String(88_000_000_000_000 + ++cae),
    fecha,
    ivaCentavos: 0,
    netoCentavos: 10_000_000,
    numero,
    tipo: 11,
    totalCentavos: 10_000_000,
    ...overrides,
  });

/** Una E del punto de venta 4 por USD 1.000 a 1450,50. */
export const voucherE = (numero: number, fecha: string, overrides: Partial<VoucherRecord> = {}): StoredVoucherRecord =>
  storedExportRecord({
    cae: String(88_000_000_000_000 + ++cae),
    cotizacion: '1450.500000',
    fecha,
    moneda: 'DOL',
    numero,
    puntoVenta: 4,
    totalCentavos: 100_000,
    ...overrides,
  });

/** El error de ARCA al pedir un último número, con su código como lo arma el gateway (`arcaErrorDetails`). */
export const arcaError = (codigo: number) =>
  new AppError(`ARCA devolvió un error: ${codigo} Lo que diga ARCA`, {
    code: 'ARCA_LAST_VOUCHER_ERROR',
    details: { errores: [{ codigo, mensaje: 'Lo que diga ARCA' }] },
  });

/** Un ARCA que tiene `issued`: el último de cada serie es el mayor, y 0 en las demás. */
export function arcaWith(
  issued: ReadonlyArray<VoucherSeries & { readonly numero: number }>,
  points = [3],
  exportPoints = [4],
): SummaryArca {
  return {
    exportPointsOfSale: async () => exportPoints,
    lastNumber: async ({ puntoVenta, tipo }) =>
      Math.max(
        0,
        ...issued.filter((one) => one.puntoVenta === puntoVenta && one.tipo === tipo).map(({ numero }) => numero),
      ),
    pointsOfSale: async () => points,
  };
}

type Changes = { readonly lastNumbers?: readonly LastNumber[] } & Partial<BilledSummaryInput>;

/** El resumen de lo guardado; ARCA tiene lo mismo, el padrón dice categoría D y no falta importar nada. */
export function summaryOf(records: readonly StoredVoucherRecord[], { lastNumbers, ...changes }: Changes = {}) {
  return buildBilledSummary({
    anterior: false,
    arca: arcaWith(records),
    confirmation: 'todo-importado',
    dueDates: () => [],
    environment: 'produccion',
    findClient: async () => undefined,
    loadTable: async () => ({ notices: [], table: BUNDLED_MONOTRIBUTO_TABLE }),
    now: NOW,
    status: async () => ({ desde: '202508', kind: 'monotributista', letter: 'D' }),
    store: memoryVoucherRecordStore(records, {}, lastNumbers),
    ...changes,
  });
}

export const jsonOf = (summary: BilledSummary) =>
  serializeSummary(summary, { cuit: OWNER.cuit, environment: summary.environment });

/** El tope de una categoría en la tabla incluida, en centavos. */
export const limitOf = (letter: string) =>
  Math.round((BUNDLED_MONOTRIBUTO_TABLE.categories.find((one) => one.letter === letter)?.grossIncomeLimit ?? 0) * 100);
