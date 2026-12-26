import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { monthArcaPeriod, parseMonthInput } from '../../lib/dates/periods';
import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { AppError } from '../../lib/errors/app-error';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { parsePeriodRange, type PeriodRangeInput } from '../../modules/period-vouchers/period-vouchers.range';
import type { VoucherDateRange } from '../../modules/vouchers/voucher-series';

import { askTextStep, type Choice, chooseStep } from './prompts';

/*
 * "¿De qué período?" de "Comprobantes de un período": devuelve con qué flags de `arcli comprobantes` se pide y sus días.
 */

type PeriodOption = 'ayer' | 'año' | 'fechas' | 'hoy' | 'mes' | 'mes-anterior' | 'otro-mes' | 'semana';

const PERIOD_CHOICES: ReadonlyArray<Choice<PeriodOption>> = [
  { name: 'Hoy', value: 'hoy' },
  { name: 'Ayer', value: 'ayer' },
  { name: 'Esta semana', value: 'semana' },
  { name: 'Este mes', value: 'mes' },
  { name: 'Mes anterior', value: 'mes-anterior' },
  { name: 'Este año', value: 'año' },
  { name: 'Otro mes', value: 'otro-mes' },
  { name: 'Entre dos fechas', value: 'fechas' },
];

/** Lo elegido: con qué flags se pide y sus días. */
export interface Period {
  readonly input: PeriodRangeInput;
  readonly option: PeriodOption;
  readonly range: VoucherDateRange;
}

/** El error de una validación como lo pide la pregunta de texto. */
function problemOf(check: () => unknown, message?: string): string | true {
  try {
    check();

    return true;
  } catch (error) {
    if (!(error instanceof AppError)) {
      throw error;
    }

    return message ?? error.message;
  }
}

/** `AAAAMMDD` como `DD/MM/AAAA`, para el comando. */
const flagDate = (arcaDate: string) => `${arcaDate.slice(6)}/${arcaDate.slice(4, 6)}/${arcaDate.slice(0, 4)}`;

async function askMonth(now: Date, previous: string | undefined): Promise<Back | string> {
  const answer = await askTextStep('¿Qué mes? (MM/AAAA)', {
    previousAnswer: previous,
    validate: (value) =>
      parseMonthInput(value, now) === undefined
        ? 'Escribí el mes como 11/2026.'
        : problemOf(() => parsePeriodRange({ periodo: value }, now)),
  });

  if (answer === BACK) {
    return BACK;
  }

  const { from } = parseMonthInput(answer, now) ?? { from: '' };

  return `${from.slice(4, 6)}/${from.slice(0, 4)}`;
}

/** Las dos fechas; volver desde la segunda vuelve a la primera. */
async function askDates(
  now: Date,
  previous: PeriodRangeInput,
): Promise<Back | { readonly desde: string; readonly hasta: string }> {
  let desde = previous.desde;

  for (;;) {
    const from = await askTextStep('¿Desde qué fecha?', {
      previousAnswer: desde,
      validate: (value) => problemOf(() => parseDateInputAsArcaDate(value, 'from', now)),
    });

    if (from === BACK) {
      return BACK;
    }

    desde = flagDate(parseDateInputAsArcaDate(from, 'from', now));

    const first = parseDateInputAsArcaDate(desde, 'from', now);
    const to = await askTextStep('¿Hasta qué fecha?', {
      defaultValue: flagDate(formatDateAsArcaDate(now)),
      previousAnswer: previous.hasta,
      validate: (value) => {
        let last: string;

        try {
          last = parseDateInputAsArcaDate(value, 'to', now);
        } catch (error) {
          return error instanceof AppError ? error.message : 'Escribí la fecha como 15/11/2026.';
        }

        return last < first ? `No puede ser anterior al ${desde}.` : true;
      },
    });

    if (to !== BACK) {
      return { desde, hasta: flagDate(parseDateInputAsArcaDate(to, 'to', now)) };
    }
  }
}

/** "¿De qué período?", con sus fechas si hace falta. Volver desde ellas vuelve a la lista. */
export async function askPeriod(previous: Period | undefined): Promise<Back | Period> {
  let option: PeriodOption = previous?.option ?? 'mes';

  for (;;) {
    const answer = await chooseStep('¿De qué período?', PERIOD_CHOICES, option);

    if (answer === BACK) {
      return BACK;
    }

    option = answer;

    // Hoy es el de ahora: el asistente puede quedar abierto de un día al otro.
    const now = new Date();
    let input: PeriodRangeInput;

    if (option === 'otro-mes') {
      const month = await askMonth(now, previous?.option === 'otro-mes' ? previous.input.periodo : undefined);

      if (month === BACK) {
        continue;
      }

      input = { periodo: month };
    } else if (option === 'fechas') {
      const dates = await askDates(now, previous?.option === 'fechas' ? previous.input : {});

      if (dates === BACK) {
        continue;
      }

      input = dates;
    } else if (option === 'mes-anterior') {
      const { from } = monthArcaPeriod(now, 1);

      input = { periodo: `${from.slice(4, 6)}/${from.slice(0, 4)}` };
    } else {
      // Sin ñ: el comando equivalente se puede escribir en cualquier teclado.
      input = { periodo: option === 'año' ? 'anio' : option };
    }

    return { input, option, range: parsePeriodRange(input, now) };
  }
}
