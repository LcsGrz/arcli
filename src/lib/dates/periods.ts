import {
  calendarDateToArcaDate,
  formatArcaDateAsArgentineDate,
  lastDayOfArcaMonth,
  toArgentineCalendarDate,
} from './arca-date';

/** Los meses en castellano, en minúscula: `MONTH_NAMES[0]` es enero. */
export const MONTH_NAMES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

/** Un mes de punta a punta: `from` es el dia 1 y `to`, el ultimo dia. */
export interface MonthPeriod {
  readonly from: string;
  readonly to: string;
}

/** Periodos de servicio para repetir una factura: el mes actual o el anterior, en formato DD/MM/YYYY. */
export type ServicePeriod = MonthPeriod;

/**
 * El mes de hoy (`monthsAgo` 0) o uno anterior, en fechas ARCA (yyyymmdd). "Hoy" es la fecha argentina; la cuenta del
 * mes se hace en UTC de punta a punta (`Date.UTC` resuelve el mes 0 y los negativos al año anterior).
 */
export function monthArcaPeriod(now: Date, monthsAgo: number): MonthPeriod {
  const today = toArgentineCalendarDate(now);
  const first = new Date(Date.UTC(today.year, today.month - 1 - monthsAgo, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  const toArca = (value: Date) =>
    calendarDateToArcaDate({ day: value.getUTCDate(), month: value.getUTCMonth() + 1, year: value.getUTCFullYear() });

  return { from: toArca(first), to: toArca(last) };
}

/** `MM/AAAA` (como muestra ARCLI los períodos), `AAAA-MM` y `AAAAMM`. */
const MONTH_FORMATS: ReadonlyArray<readonly [RegExp, (match: RegExpExecArray) => readonly [string, string]]> = [
  [/^(\d{1,2})\/(\d{4})$/, (match) => [match[2] ?? '', match[1] ?? '']],
  [/^(\d{4})-(\d{2})$/, (match) => [match[1] ?? '', match[2] ?? '']],
  [/^(\d{4})(\d{2})$/, (match) => [match[1] ?? '', match[2] ?? '']],
];

/** Las palabras de mes, con cuántos meses atrás es: las mismas en un desde o hasta y en un período. */
const MONTH_WORDS: ReadonlyMap<string, number> = new Map([
  ['mes-actual', 0],
  ['mes-pasado', 1],
]);

/** El mes de `mes-actual` o `mes-pasado`, sin distinguir mayúsculas, o `undefined` si no es una de las dos. */
export function parseMonthWord(raw: string, now: Date): MonthPeriod | undefined {
  const monthsAgo = MONTH_WORDS.get(raw.trim().toLowerCase());

  return monthsAgo === undefined ? undefined : monthArcaPeriod(now, monthsAgo);
}

/**
 * Un mes de punta a punta, escrito a mano (`MM/AAAA`, `AAAA-MM` o `AAAAMM`) o con palabras (`mes` o `mes-actual`, el de
 * `now`, y `mes-pasado`), o `undefined` si no es un mes.
 */
export function parseMonthInput(raw: string, now: Date): MonthPeriod | undefined {
  const value = raw.trim();
  const named = parseMonthWord(value.toLowerCase() === 'mes' ? 'mes-actual' : value, now);

  if (named) {
    return named;
  }

  for (const [pattern, pick] of MONTH_FORMATS) {
    const match = pattern.exec(value);

    if (match) {
      const [year, month] = pick(match);

      return Number(month) < 1 || Number(month) > 12 || Number(year) < 1000
        ? undefined
        : arcaMonth(`${year}${month.padStart(2, '0')}`);
    }
  }

  return undefined;
}

/** El mes `yyyymm`, del día 1 al último, en fechas ARCA. */
function arcaMonth(yearMonth: string): MonthPeriod {
  const from = `${yearMonth}01`;

  return { from, to: lastDayOfArcaMonth(from) };
}

function toArgentinePeriod(period: MonthPeriod): ServicePeriod {
  return { from: formatArcaDateAsArgentineDate(period.from), to: formatArcaDateAsArgentineDate(period.to) };
}

export function currentMonthPeriod(now: Date): ServicePeriod {
  return toArgentinePeriod(monthArcaPeriod(now, 0));
}

export function previousMonthPeriod(now: Date): ServicePeriod {
  return toArgentinePeriod(monthArcaPeriod(now, 1));
}
