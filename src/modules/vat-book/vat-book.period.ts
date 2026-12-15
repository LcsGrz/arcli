import { arcaDateToIsoDate, toArgentineCalendarDate } from '../../lib/dates/arca-date';
import { MONTH_NAMES, monthArcaPeriod } from '../../lib/dates/periods';
import { InputValidationError } from '../../lib/errors/app-error';
import { upperFirst } from '../../lib/text/title-case';

/** El mes del libro: del primero al último día (`YYYY-MM-DD`) y el mes (`YYYY-MM`). */
export interface VatBookPeriod {
  readonly desde: string;
  readonly hasta: string;
  readonly periodo: string;
}

/** `MM/AAAA` (como muestra ARCLI los períodos), `AAAA-MM` y `AAAAMM`. */
const PERIOD_FORMATS: ReadonlyArray<readonly [RegExp, (match: RegExpExecArray) => readonly [string, string]]> = [
  [/^(\d{1,2})\/(\d{4})$/, (match) => [match[2] ?? '', match[1] ?? '']],
  [/^(\d{4})-(\d{2})$/, (match) => [match[1] ?? '', match[2] ?? '']],
  [/^(\d{4})(\d{2})$/, (match) => [match[1] ?? '', match[2] ?? '']],
];

/** `noviembre de 2026`. */
export function formatVatBookMonth(periodo: string): string {
  const [year, month] = periodo.split('-');

  return `${MONTH_NAMES[Number(month) - 1] ?? month} de ${year}`;
}

function invalidPeriod(raw: string): InputValidationError {
  return new InputValidationError(
    `\`--periodo\` "${raw}" no es un mes válido: usá MM/AAAA (por ejemplo, 11/2026), AAAA-MM o AAAAMM.`,
  );
}

/** El año y el mes escritos, o `undefined` si no tienen ninguna de las formas. */
function readYearMonth(raw: string): { readonly month: number; readonly year: number } | undefined {
  for (const [pattern, pick] of PERIOD_FORMATS) {
    const match = pattern.exec(raw.trim());

    if (match) {
      const [year, month] = pick(match);

      return { month: Number(month), year: Number(year) };
    }
  }

  return undefined;
}

function periodOf(year: number, month: number): VatBookPeriod {
  // El 15 al mediodía argentino: cae en ese mes en cualquier huso.
  const { from, to } = monthArcaPeriod(new Date(Date.UTC(year, month - 1, 15, 15)), 0);

  return { desde: arcaDateToIsoDate(from), hasta: arcaDateToIsoDate(to), periodo: arcaDateToIsoDate(from).slice(0, 7) };
}

/**
 * El mes del libro. Sin valor, el anterior al de `now` en hora argentina (el que se presenta). Un mes mal escrito, o
 * uno que en la Argentina todavía no terminó (su numeración puede seguir), es un error de entrada. Va antes de abrir la
 * base: la de memoria no valida el período.
 */
export function parseVatBookPeriod(raw: string | undefined, now: Date): VatBookPeriod {
  if (raw === undefined) {
    const { from } = monthArcaPeriod(now, 1);

    return periodOf(Number(from.slice(0, 4)), Number(from.slice(4, 6)));
  }

  const written = readYearMonth(raw);

  if (!written || written.month < 1 || written.month > 12 || written.year < 1000) {
    throw invalidPeriod(raw);
  }

  const today = toArgentineCalendarDate(now);
  const period = periodOf(written.year, written.month);

  if (written.year * 12 + written.month >= today.year * 12 + today.month) {
    const previous = periodOf(...previousMonth(today));

    throw new InputValidationError(
      `${upperFirst(formatVatBookMonth(period.periodo))} todavía no terminó.`,
      undefined,
      `Probá con un mes cerrado, como \`--periodo ${previous.periodo.slice(5)}/${previous.periodo.slice(0, 4)}\`.`,
    );
  }

  return period;
}

function previousMonth({ month, year }: { readonly month: number; readonly year: number }): [number, number] {
  return month === 1 ? [year - 1, 12] : [year, month - 1];
}
