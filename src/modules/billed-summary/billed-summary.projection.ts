import { isoDateToArcaDate } from '../../lib/dates/arca-date';
import { categoryForGrossIncome, type MonotributoTable } from '../monotributo/monotributo';
import { fromCents } from '../vouchers/voucher-record.values';

import { type MeasuredVoucher, sumCents } from './billed-summary.amounts';
import { monthOf, periodMonths } from './billed-summary.period';
import type { SummaryLimit, SummaryPeriod, SummaryProjection } from './billed-summary.types';

/*
 * La estimación de `arcli resumen`: si se sigue facturando al mismo ritmo, cómo cierra el período y en qué mes se pasa el
 * tope. El ritmo es el promedio de los últimos meses completos. Es un criterio de ARCLI, no una regla de ARCA.
 */

/** Cuántos meses completos se promedian, y con cuántos menos no se estima. */
const AVERAGED_MONTHS = 6;
export const MIN_AVERAGED_MONTHS = 3;

interface ProjectionInput {
  /** La categoría empezó dentro del período. */
  readonly categoriaDesde: string | undefined;
  /** La fecha del primer comprobante que se conoce, aunque sea de antes del período. */
  readonly firstDate: string | undefined;
  readonly limite: Pick<SummaryLimit, 'restoCentavos' | 'topeCentavos'>;
  /** El que está en curso. */
  readonly periodo: SummaryPeriod;
  readonly table: MonotributoTable;
  /** Todos los del período, también los que tienen fecha posterior a hoy. */
  readonly vouchers: readonly MeasuredVoucher[];
}

export function projectPeriod(input: ProjectionInput): SummaryProjection {
  const { categoriaDesde, firstDate, limite, periodo, table, vouchers } = input;

  // Puede ser una inscripción: ARCA mira lo facturado llevado a 12 meses, y con los meses que hay el total queda corto.
  if (categoriaDesde !== undefined && firstDate !== undefined && firstDate >= periodo.desde) {
    return { resultado: 'recien-inscripto' };
  }

  const currentMonth = monthOf(periodo.hasta);
  const months = periodMonths(periodo);
  const vouchersOf = (month: string) => vouchers.filter(({ fecha }) => monthOf(fecha) === month);
  // El mes en que se empezó a facturar no está completo, salvo que el primer comprobante sea del día 1.
  const averaged = months
    .filter((month) => month < currentMonth && firstDate !== undefined && `${month}01` >= isoDateToArcaDate(firstDate))
    .slice(-AVERAGED_MONTHS);

  if (averaged.length < MIN_AVERAGED_MONTHS) {
    return { meses: averaged.length, resultado: 'pocos-meses' };
  }

  const promedioCentavos = Math.round(
    averaged.reduce((sum, month) => sum + sumCents(vouchersOf(month)), 0) / averaged.length,
  );
  let totalCentavos = sumCents(vouchers.filter(({ fecha }) => monthOf(fecha) < currentMonth));
  let mesDelTope: string | undefined;

  // Lo ya emitido cuenta en su mes, aunque la fecha no haya llegado, y se le suma lo que falta para el promedio. Lo que
  // falta se mide sin las notas de crédito: anular algo de antes resta, no quiere decir que se vaya a facturar más.
  for (const month of months.filter((one) => one >= currentMonth)) {
    const issued = vouchersOf(month);
    const billed = sumCents(issued.filter(({ cents }) => cents > 0));

    totalCentavos += sumCents(issued) + Math.max(0, promedioCentavos - billed);
    mesDelTope ??= totalCentavos > limite.topeCentavos ? month : undefined;
  }

  const categoria = categoryForGrossIncome(table, fromCents(totalCentavos))?.letter;
  const estimate = {
    ...(categoria ? { categoria } : {}),
    meses: averaged.length,
    promedioCentavos,
    totalCentavos,
  };

  if (limite.restoCentavos < 0) {
    return { ...estimate, resultado: 'ya-pasado' };
  }

  // Con una nota de crédito con fecha posterior a hoy se puede pasar en el medio y cerrar abajo: cuenta el cierre.
  return mesDelTope === undefined || totalCentavos <= limite.topeCentavos
    ? { ...estimate, resultado: 'no-se-pasa' }
    : { ...estimate, mesDelTope, resultado: 'se-pasa' };
}
