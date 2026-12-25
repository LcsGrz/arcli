import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { haveSameShortcut } from '../catalog/voucher-kind-map';
import { isCreditNoteType } from '../catalog/voucher-types';
import type { FacturaA } from '../catalog/voucher-values';
import type { StoredClient } from '../clients/client-store';
import type { ArcliEnvironment } from '../config/config.schemas';
import { lacksClientName, withClientName } from '../vouchers/voucher-client-name';
import type { StoredVoucherRecord, VoucherRecordStore } from '../vouchers/voucher-record-store';
import {
  bySeries,
  longRangeFix,
  readOutOfPeriod,
  type VoucherDateRange,
  type VoucherSeries,
} from '../vouchers/voucher-series';

import { type ClientFilter, recordsOfClient } from './period-vouchers.client';
import { checkPeriodNumbering, missingVouchersLookups, type PeriodNumbering } from './period-vouchers.missing';

/*
 * El caso de uso de `arcli comprobantes`: los comprobantes guardados de un período, cuánto suman y qué números pueden
 * faltar. Lee la base en una sola lectura, no escribe y no va a ARCA.
 */

/** Lo que se pidió; sin indicar, todos. */
interface PeriodVouchersFilter {
  readonly cliente?: ClientFilter;
  readonly puntoVenta?: number;
  /** El código de ARCA. */
  readonly tipo?: number;
}

/** Lo que suma una moneda, con las notas de crédito restando. */
export interface CurrencyTotal {
  readonly cantidad: number;
  /** El código de ARCA (`PES`); `undefined` si el comprobante se guardó sin la moneda. */
  readonly moneda?: string;
  readonly totalCentavos: number;
}

export interface PeriodVouchers extends PeriodNumbering {
  readonly filtros: PeriodVouchersFilter;
  readonly periodo: VoucherDateRange;
  /** Del más viejo al más nuevo. */
  readonly records: readonly StoredVoucherRecord[];
  /** Los pesos primero y las demás por su código. */
  readonly totales: readonly CurrencyTotal[];
}

export interface FindPeriodVouchersInput {
  /**
   * Los clientes guardados: el nombre de lo guardado sin él y las E de uno del exterior. Se piden solo si hacen falta, y
   * si no se pueden leer sale igual, sin eso.
   */
  readonly clients: () => Promise<readonly StoredClient[]>;
  /** El entorno que llevan los comandos sugeridos (`--testing`) cuando no es el de la config. */
  readonly commandEnvironment?: ArcliEnvironment;
  /** El de lo guardado: en testing no hay archivo de Mis Comprobantes para importar. */
  readonly environment: ArcliEnvironment;
  readonly facturaA?: FacturaA;
  readonly filtros: PeriodVouchersFilter;
  readonly now: Date;
  readonly periodo: VoucherDateRange;
  readonly store: Pick<VoucherRecordStore, 'findByNumbers' | 'readPeriod'>;
}

export async function findPeriodVouchers({
  clients,
  commandEnvironment,
  environment,
  facturaA,
  filtros,
  now,
  periodo,
  store,
}: FindPeriodVouchersInput): Promise<PeriodVouchers> {
  const read = await store.readPeriod(periodo.desde, periodo.hasta);
  const isAsked = ({ puntoVenta, tipo }: VoucherSeries) =>
    (filtros.puntoVenta === undefined || filtros.puntoVenta === puntoVenta) &&
    (filtros.tipo === undefined || haveSameShortcut(filtros.tipo, tipo));
  // El cliente no filtra lo que se controla: un número que falta no se sabe de quién es, y uno de otro no falta.
  const series = {
    boundaries: read.boundaries.filter(isAsked),
    facturaA,
    lastNumbers: read.lastNumbers.filter(isAsked),
    periodo,
    records: read.records.filter(isAsked),
  };
  const today = formatDateAsArcaDate(now);
  const outside = await readOutOfPeriod(store, (found) => missingVouchersLookups({ ...series, ...found }, today));
  const suffix = commandEnvironment === undefined ? '' : ` --${commandEnvironment}`;
  const { cliente } = filtros;
  const needsClients = cliente?.id !== undefined || series.records.some(lacksClientName);
  const saved = needsClients ? await clients().catch(() => []) : [];
  const asked = cliente === undefined ? series.records : recordsOfClient(cliente, series.records, saved);
  const byDocument = new Map(saved.map((client) => [client.numeroDocumento, client]));
  const named = await Promise.all(asked.map((record) => withClientName(record, async (doc) => byDocument.get(doc))));
  const records = named.toSorted(oldestFirst);
  const { completo, faltantes } = checkPeriodNumbering({ ...series, ...outside }, today);

  return {
    completo,
    faltantes: faltantes.map((missing) => {
      const last = read.lastNumbers.find((lastNumber) => bySeries(lastNumber, missing) === 0)?.numero;
      const fixed = { ...missing, ...longRangeFix({ ...missing, facturaA }, environment, last) };

      return { ...fixed, comando: `${fixed.comando}${suffix}` };
    }),
    filtros,
    periodo,
    records,
    totales: totalsByCurrency(records),
  };
}

function oldestFirst(left: StoredVoucherRecord, right: StoredVoucherRecord): number {
  return (
    left.fecha.localeCompare(right.fecha) ||
    left.puntoVenta - right.puntoVenta ||
    left.tipo - right.tipo ||
    left.numero - right.numero
  );
}

/** Un importe con el signo con que suma: en una nota de crédito, en negativo. ARCA y la base los tienen en positivo. */
export function signedCents(tipo: number, cents: number): number;
export function signedCents(tipo: number, cents: number | undefined): number | undefined;
export function signedCents(tipo: number, cents: number | undefined): number | undefined {
  // `0 - 0` y no `-0`, que se escribiría `-0,00`.
  return cents !== undefined && isCreditNoteType(tipo) ? 0 - cents : cents;
}

/** En centavos enteros, así no hay redondeo; cada moneda aparte, sin convertir. */
export function totalsByCurrency(
  records: ReadonlyArray<Pick<StoredVoucherRecord, 'moneda' | 'tipo' | 'totalCentavos'>>,
): CurrencyTotal[] {
  const totals = new Map<string | undefined, { cantidad: number; totalCentavos: number }>();

  for (const { moneda, tipo, totalCentavos } of records) {
    const total = totals.get(moneda) ?? { cantidad: 0, totalCentavos: 0 };

    total.cantidad += 1;
    total.totalCentavos += signedCents(tipo, totalCentavos);
    totals.set(moneda, total);
  }

  const rank = (moneda: string | undefined) => (moneda === ARCA_LOCAL_CURRENCY_CODE ? '' : (moneda ?? '~'));

  return [...totals.entries()]
    .map(([moneda, total]) => ({ moneda, ...total }))
    .toSorted((left, right) => rank(left.moneda).localeCompare(rank(right.moneda)));
}
