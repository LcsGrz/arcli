import {
  addDaysToArcaDate,
  arcaDateToInstant,
  arcaDateToIsoDate,
  calendarDateToArcaDate,
  formatDateAsArcaDate,
  isoDateToArcaDate,
  lastDayOfArcaMonth,
  minArcaDate,
  toArgentineCalendarDate,
} from '../../lib/dates/arca-date';
import { monthArcaPeriod } from '../../lib/dates/periods';
import type { VoucherDateRange } from '../vouchers/voucher-series';

import type { SummaryPeriod } from './billed-summary.types';

/*
 * Los 12 meses que mira ARCA. Al terminar cada semestre calendario se suman los 12 meses de antes: de enero a diciembre,
 * o de julio a junio (RG 4309/2018, arts. 18 a 21). La exclusión, en cambio, mira los últimos 12 meses corridos hasta
 * cada ingreso (Ley 24.977, anexo, art. 20 inc. a). "Hoy" es siempre el día en la Argentina.
 */

/** Con `anterior`, el que cerró con el último semestre, entero; si no, el que cierra con el semestre en curso, hasta hoy. */
export function summaryPeriod(now: Date, anterior: boolean): SummaryPeriod {
  const { month, year } = toArgentineCalendarDate(now);
  const isSecondHalf = month >= 7;
  // El semestre en curso cierra el año calendario si es el segundo; el anterior, si estamos en el primero.
  const isCalendarYear = isSecondHalf !== anterior;
  const closingYear = anterior && !isSecondHalf ? year - 1 : year;
  const [desde, cierre] = isCalendarYear
    ? [`${closingYear}-01-01`, `${closingYear}-12-31`]
    : [`${closingYear - 1}-07-01`, `${closingYear}-06-30`];

  return { cierre, desde, hasta: anterior ? cierre : arcaDateToIsoDate(formatDateAsArcaDate(now)) };
}

/** El mes (`yyyymm`) de una fecha `YYYY-MM-DD`. */
export const monthOf = (iso: string): string => isoDateToArcaDate(iso).slice(0, 6);

/** Los 12 meses (`yyyymm`) de un período. */
export function periodMonths({ desde }: Pick<SummaryPeriod, 'desde'>): string[] {
  const first = arcaDateToInstant(isoDateToArcaDate(desde));

  return Array.from({ length: 12 }, (_, index) => monthArcaPeriod(first, -index).from.slice(0, 6));
}

/** El primer día de los 12 meses de antes de un período. */
export const yearBefore = (desde: string): string => `${Number(desde.slice(0, 4)) - 1}${desde.slice(4)}`;

/** Los últimos 12 meses corridos, con hoy: el 23/12/2026, desde el 24/12/2025. */
export function lastTwelveMonths(now: Date): VoucherDateRange {
  const { day, month, year } = toArgentineCalendarDate(now);
  const firstOfMonth = calendarDateToArcaDate({ day: 1, month, year: year - 1 });
  // El 29/2, el 28 del año anterior.
  const sameDay = minArcaDate(
    `${firstOfMonth.slice(0, 6)}${String(day).padStart(2, '0')}`,
    lastDayOfArcaMonth(firstOfMonth),
  );

  return {
    desde: arcaDateToIsoDate(addDaysToArcaDate(sameDay, 1)),
    hasta: arcaDateToIsoDate(formatDateAsArcaDate(now)),
  };
}

/** Los días por los que se pregunta si falta importar algo: los del período y los de los últimos 12 meses. */
export function confirmationRange(now: Date, anterior: boolean): VoucherDateRange {
  const { desde } = summaryPeriod(now, anterior);
  const window = lastTwelveMonths(now);

  return { desde: desde < window.desde ? desde : window.desde, hasta: window.hasta };
}

/** En enero, febrero, julio y agosto el trámite mira el período que ya cerró. */
export function isRecategorizationMonth(now: Date): boolean {
  return [1, 2, 7, 8].includes(toArgentineCalendarDate(now).month);
}
