import { addDaysToArcaDate, arcaDateToIsoDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import type { VoucherPeriod } from '../vouchers/voucher-record-store';
import type { VoucherDateRange } from '../vouchers/voucher-series';

import { type MeasuredRecord, percentageOf, sumCents } from './billed-summary.amounts';
import { countNewClients } from './billed-summary.clients';
import { yearBefore } from './billed-summary.period';
import type { BilledSummaryInput, SummaryComparison, SummaryGap } from './billed-summary.types';

/*
 * Lo facturado contra las mismas fechas de un año antes. Sale de lo guardado y de la numeración que ARCA ya informó para
 * el período: no se le pide nada más. Si no está comprobado que estén los dos tramos, no se compara: un total al que le
 * falta algo diría que se viene mejor de lo que es.
 */

/** Desde cuándo se busca si un cliente ya tenía comprobantes: antes que cualquier CAE. */
const FIRST_DATE = '1900-01-01';

/** Las mismas fechas, un año antes. */
export const rangeYearBefore = ({ desde, hasta }: VoucherDateRange): VoucherDateRange => ({
  desde: yearBefore(desde),
  hasta: yearBefore(hasta),
});

interface ComparisonInput {
  /** Los de un tramo en pesos, con lo que les falta. */
  readonly measure: (
    saved: VoucherPeriod,
    range: VoucherDateRange,
  ) => Promise<{ readonly gaps: readonly SummaryGap[]; readonly vouchers: readonly MeasuredRecord[] }>;
  readonly periodo: VoucherDateRange;
  readonly store: Pick<BilledSummaryInput['store'], 'readPeriod'>;
  /** Los del período, comprobado que no falta ninguno. */
  readonly vouchers: readonly MeasuredRecord[];
}

export async function compareWithYearBefore({
  measure,
  periodo,
  store,
  vouchers,
}: ComparisonInput): Promise<SummaryComparison> {
  const before = rangeYearBefore(periodo);
  const saved = await store.readPeriod(before.desde, before.hasta);
  const { gaps, vouchers: older } = await measure(saved, before);

  if (saved.records.length === 0 || gaps.length > 0) {
    return {
      faltantes: gaps,
      motivo: saved.records.length === 0 ? 'anterior-sin-comprobantes' : 'anterior-incompleto',
      periodo: before,
    };
  }

  const dayBefore = arcaDateToIsoDate(addDaysToArcaDate(isoDateToArcaDate(periodo.desde), -1));
  const history = await store.readPeriod(FIRST_DATE, dayBefore);
  const totalCentavos = sumCents(older);
  const diferenciaCentavos = sumCents(vouchers) - totalCentavos;
  const clientesNuevos = countNewClients(vouchers, history.records);

  return {
    ...(clientesNuevos === undefined ? {} : { clientesNuevos }),
    diferenciaCentavos,
    periodo: before,
    ...(totalCentavos > 0 ? { porcentaje: percentageOf(diferenciaCentavos, totalCentavos) } : {}),
    totalCentavos,
  };
}
