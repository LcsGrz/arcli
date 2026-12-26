import { arcaDateToIsoDate } from '../../lib/dates/arca-date';
import { MONTH_NAMES, monthArcaPeriod, type MonthPeriod, parseMonthInput } from '../../lib/dates/periods';
import { InputValidationError } from '../../lib/errors/app-error';
import { upperFirst } from '../../lib/text/title-case';

/** El mes del libro: del primero al último día (`YYYY-MM-DD`) y el mes (`YYYY-MM`). */
export interface VatBookPeriod {
  readonly desde: string;
  readonly hasta: string;
  readonly periodo: string;
}

/** `noviembre de 2026`. */
export function formatVatBookMonth(periodo: string): string {
  const [year, month] = periodo.split('-');

  return `${MONTH_NAMES[Number(month) - 1] ?? month} de ${year}`;
}

function invalidPeriod(raw: string): InputValidationError {
  return new InputValidationError(
    `\`--periodo\` "${raw}" no es un mes válido: usá MM/AAAA (por ejemplo, 11/2026), AAAA-MM, AAAAMM o mes-pasado.`,
  );
}

function toVatBookPeriod({ from, to }: MonthPeriod): VatBookPeriod {
  return { desde: arcaDateToIsoDate(from), hasta: arcaDateToIsoDate(to), periodo: arcaDateToIsoDate(from).slice(0, 7) };
}

/**
 * El mes del libro. Sin valor, el anterior al de `now` en hora argentina (el que se presenta). Un mes mal escrito, o
 * uno que en la Argentina todavía no terminó (su numeración puede seguir), es un error de entrada. Va antes de abrir la
 * base: la de memoria no valida el período.
 */
export function parseVatBookPeriod(raw: string | undefined, now: Date): VatBookPeriod {
  const previous = toVatBookPeriod(monthArcaPeriod(now, 1));

  if (raw === undefined) {
    return previous;
  }

  const written = parseMonthInput(raw, now);

  if (!written) {
    throw invalidPeriod(raw);
  }

  const period = toVatBookPeriod(written);

  if (written.from >= monthArcaPeriod(now, 0).from) {
    throw new InputValidationError(
      `${upperFirst(formatVatBookMonth(period.periodo))} todavía no terminó.`,
      undefined,
      `Probá con un mes cerrado, como \`--periodo ${previous.periodo.slice(5)}/${previous.periodo.slice(0, 4)}\`.`,
    );
  }

  return period;
}
