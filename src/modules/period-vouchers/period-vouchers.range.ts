import {
  addDaysToArcaDate,
  arcaDateToInstant,
  arcaDateToIsoDate,
  formatArcaDateAsArgentineDate,
  formatDateAsArcaDate,
} from '../../lib/dates/arca-date';
import { monthArcaPeriod, type MonthPeriod, parseMonthInput } from '../../lib/dates/periods';
import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { InputValidationError } from '../../lib/errors/app-error';
import type { VoucherDateRange } from '../vouchers/voucher-series';

/** Lo que se escribió para pedir el período: `periodo`, o `desde` con `hasta` o sin él. */
export interface PeriodRangeInput {
  readonly desde?: string;
  readonly hasta?: string;
  readonly periodo?: string;
}

/** Las palabras de `--periodo`: también las ofrece el autocompletado. */
export const PERIOD_WORDS = ['hoy', 'ayer', 'semana', 'mes', 'año'] as const;

/** El primer año de `--periodo`: uno de antes está mal escrito (`1026` por `2026`). Regla propia de ARCLI. */
const FIRST_YEAR = '2000';

function yearPeriod(year: string): MonthPeriod {
  return { from: `${year}0101`, to: `${year}1231` };
}

/** De lunes a domingo, la semana de ese día. */
function weekPeriod(today: string): MonthPeriod {
  // `getUTCDay` cuenta desde el domingo (0).
  const sinceMonday = (arcaDateToInstant(today).getUTCDay() + 6) % 7;
  const from = addDaysToArcaDate(today, -sinceMonday);

  return { from, to: addDaysToArcaDate(from, 6) };
}

function invalidPeriod(raw: string): InputValidationError {
  return new InputValidationError(
    `\`--periodo\` "${raw}" no es un período válido: usá ${PERIOD_WORDS.join(', ')}, un día (15/11/2026), un mes (11/2026) o un año (2026).`,
    undefined,
    'Para otro rango, usá `--desde` y `--hasta`.',
  );
}

function parsePeriod(raw: string, now: Date): MonthPeriod {
  // `año` escrito desde macOS puede traer la tilde de la ñ aparte.
  const value = raw.trim().toLowerCase().normalize('NFC');
  const today = formatDateAsArcaDate(now);

  if (value === 'semana') {
    return weekPeriod(today);
  }

  if (value === 'mes') {
    return monthArcaPeriod(now, 0);
  }

  if (value === 'año' || value === 'anio') {
    return yearPeriod(today.slice(0, 4));
  }

  if (/^[1-9]\d{3}$/.test(value)) {
    return yearPeriod(value);
  }

  const month = parseMonthInput(value);

  if (month) {
    return month;
  }

  try {
    const day = parseDateInputAsArcaDate(value, 'day', now);

    return { from: day, to: day };
  } catch (error) {
    // El error de una fecha nombra solo los formatos de un día: acá también valen un mes, un año y las palabras.
    throw error instanceof InputValidationError ? invalidPeriod(raw) : error;
  }
}

function parseFromTo(desde: string, hasta: string | undefined, now: Date): MonthPeriod {
  const from = parseDateInputAsArcaDate(desde, 'from', now);
  const to = hasta === undefined ? formatDateAsArcaDate(now) : parseDateInputAsArcaDate(hasta, 'to', now);

  if (from > to) {
    const fromLabel = formatArcaDateAsArgentineDate(from);

    throw new InputValidationError(
      hasta === undefined
        ? `\`--desde\` (${fromLabel}) es posterior a hoy: sumá \`--hasta\`.`
        : `\`--desde\` (${fromLabel}) es posterior a \`--hasta\` (${formatArcaDateAsArgentineDate(to)}).`,
    );
  }

  return { from, to };
}

/**
 * Los días que se piden, los dos incluidos, en `YYYY-MM-DD`. "Hoy" es el de `now` en la Argentina. Sin nada escrito, el
 * mes en curso; solo `desde`, hasta hoy.
 */
export function parsePeriodRange({ desde, hasta, periodo }: PeriodRangeInput, now: Date): VoucherDateRange {
  if (periodo !== undefined && (desde !== undefined || hasta !== undefined)) {
    throw new InputValidationError('`--periodo` no se combina con `--desde` ni `--hasta`: usá uno u otro.');
  }

  if (hasta !== undefined && desde === undefined) {
    throw new InputValidationError('`--hasta` necesita `--desde`: el primer día del período.');
  }

  const { from, to } = desde === undefined ? parsePeriod(periodo ?? 'mes', now) : parseFromTo(desde, hasta, now);

  if (periodo !== undefined && from.slice(0, 4) < FIRST_YEAR) {
    throw new InputValidationError(`\`--periodo\` "${periodo}" es de antes de ${FIRST_YEAR}: revisá el año.`);
  }

  return { desde: arcaDateToIsoDate(from), hasta: arcaDateToIsoDate(to) };
}
