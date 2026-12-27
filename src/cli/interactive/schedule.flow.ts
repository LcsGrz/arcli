import { formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { RELATIVE_DAY_WORDS_TEXT } from '../../lib/dates/date-input-text';
import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { errorText } from '../../lib/files/file-error';
import { isNote } from '../../modules/catalog/voucher-kind-map';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { BACK, type Back, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import type { NewPending } from '../../modules/pending/pending-store';
import { MONTHLY } from '../../modules/pending/scheduled-series';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, writeTerminalOutput, writeTerminalRaw } from '../../ui';
import type { CliArcaRuntime } from '../arca-runtime';
import { readScheduleDay } from '../commands/schedule-flag';
import { REPEAT_FLAG, SCHEDULE_FLAG } from '../commands/schedule-flag.texts';
import { isPromptCancellation } from '../prompt-cancellation';
import { SCHEDULE_YES_LABEL, scheduleVoucher } from '../schedule';

import { actionChoice } from './action-choice';
import { copyCommandKey } from './copy-command-key';
import { chooseOne, chooseStep } from './prompts';
import { showAssistantError } from './show-assistant-error';
import { dateStep } from './steps/date';

/*
 * "No, programar para otro día" de "¿Emitimos?": lo que hace `--programar` (con `--repetir mensual`), preguntado. Vale
 * para todas las familias, porque lo usa el cierre común (`closeWithEmission`). Nunca emite.
 */

/** Lo que cada familia sabe de programar su comprobante. `P` es su vista previa. */
export interface ClosingSchedule<P> {
  /** Tira lo que `--programar` rechaza, sin nombrar flags; con `repeats`, también lo de `--repetir`. */
  readonly assert: (repeats: boolean) => Promise<void> | void;
  /** El comprobante como sale ese día (`yyyymmdd`): lo que se muestra y lo que se guarda. */
  readonly prepare: (day: string, repeats: boolean) => Promise<{ readonly pending: NewPending; readonly previewed: P }>;
  readonly runtime: CliArcaRuntime;
}

interface ScheduleOptions<P> {
  /** El de la emisión, sin `--programar`. Sin él (un archivo editado), no se muestra. */
  readonly equivalentCommand: (() => string) | undefined;
  readonly format: (previewed: P) => string;
  readonly schedule: ClosingSchedule<P>;
  readonly voucherKind: Parameters<typeof isNote>[0];
}

interface ScheduleState {
  /** `dd/mm/aaaa`. */
  readonly day?: string;
  readonly repeats?: boolean;
}

/** Lo que rechaza `assert`, o nada. */
async function rejectionOf(assert: () => Promise<void> | void): Promise<unknown> {
  try {
    await assert();

    return undefined;
  } catch (error) {
    return error;
  }
}

/** Lo que se puede escribir para el día en que sale: ninguno pasado. */
const DAY_WORDS_TEXT = 'hoy, mañana o +N';

function validateDay(value: string): string | true {
  const now = systemClock.now();

  try {
    return (
      parseDateInputAsArcaDate(value, 'day', now) >= formatDateAsArcaDate(now) ||
      'Tiene que ser hoy o un día posterior.'
    );
  } catch (error) {
    return errorText(error).replaceAll(RELATIVE_DAY_WORDS_TEXT, DAY_WORDS_TEXT);
  }
}

function scheduleSteps(repeatable: boolean): Array<WizardStep<ScheduleState>> {
  return [
    dateStep<ScheduleState>({
      date: fieldLens('day'),
      inputHelp: DAY_WORDS_TEXT,
      message: `¿Qué día sale?`,
      name: 'dia',
      validate: () => validateDay,
    }),
    {
      name: 'repite',
      run: async (_state, { previous }) => {
        const repeats = await chooseStep(
          '¿Se repite?',
          [
            { name: 'Solo una vez', value: false },
            { name: 'Todos los meses', value: true },
          ],
          previous?.repeats ?? false,
        );

        return repeats === BACK ? BACK : { repeats };
      },
      skip: () => !repeatable,
    },
  ];
}

/** "No" en "¿Lo programamos?": se vuelve a "¿Emitimos?". */
const DECLINED = 'no';

type Answer = Back | typeof DECLINED;

/** "Sí, programarlo" o "No", con el cursor en "No". Esc vuelve a la pregunta anterior. */
function askToSchedule(command: (() => string) | undefined) {
  return (panel: string, question: string): Promise<Answer | true> => {
    writeTerminalRaw(`\n${panel}\n`);

    return chooseOne<Answer | true>(
      question,
      [actionChoice('check', SCHEDULE_YES_LABEL, true), actionChoice('cross', 'No', DECLINED)],
      DECLINED,
      {
        compactTop: true,
        escapeLabel: 'volver',
        escapeValue: BACK,
        filter: false,
        ...(command ? { keys: [copyCommandKey(command)] } : {}),
      },
    );
  };
}

/**
 * Qué día, si se repite, la vista previa de ese día y la confirmación. BACK (Esc en la primera pregunta, "No", o algo que
 * `--programar` no admite) vuelve a "¿Emitimos?" sin tocar la factura. Si no, quedó programado.
 */
export async function scheduleFromAssistant<P>(options: ScheduleOptions<P>): Promise<Back | undefined> {
  const { equivalentCommand, format, schedule, voucherKind } = options;

  // En moneda extranjera sin cotización escrita no va una sola vez, pero sí todos los meses.
  const rejected = await rejectionOf(() => schedule.assert(false));
  const repeatable = !isNote(voucherKind);

  if (rejected && (!repeatable || (await rejectionOf(() => schedule.assert(true))))) {
    await showAssistantError(rejected);

    return BACK;
  }

  let isSaved = false;
  let isDeclined = false;
  const state = await runWizard<ScheduleState>(scheduleSteps(repeatable), {}, undefined, {
    confirm: async ({ day, repeats = false }) => {
      const date = readScheduleDay(requireStepValue(day, 'day'), systemClock.now());
      const command =
        equivalentCommand &&
        (() =>
          `${equivalentCommand()} ${SCHEDULE_FLAG} ${formatArcaDateAsArgentineDate(date)}${repeats ? ` ${REPEAT_FLAG} ${MONTHLY}` : ''}`);

      try {
        // Lo que no va con lo elegido en "¿Se repite?" se dice acá y se vuelve a preguntar.
        await schedule.assert(repeats);

        const prepared = await schedule.prepare(date, repeats);
        const answer = await scheduleVoucher<Answer>({
          ask: askToSchedule(command),
          asks: true,
          command: command?.(),
          onSaved: () => {
            isSaved = true;
          },
          pending: prepared.pending,
          preview: {
            json: () => ({}),
            text: () => format(prepared.previewed),
            // Van en la vista previa: esto es para el `--json`.
            warnings: undefined,
          },
          runtime: { ...schedule.runtime, outputJson: false },
        });

        isDeclined = answer === DECLINED;

        return answer === BACK ? BACK : undefined;
      } catch (error) {
        // Ya guardado, volver a preguntar lo programaría dos veces.
        if (isSaved) {
          await showAssistantError(error);
          writeTerminalOutput(noticePanel('Quedó programado igual: está en "Programados".', 'warning'));

          return undefined;
        }

        if (isPromptCancellation(error)) {
          throw error;
        }

        // Una fecha que no va con ese comprobante, o ARCA que no contesta: se vuelve sin perder nada.
        await showAssistantError(error);

        return BACK;
      }
    },
  });

  return state && !isDeclined ? undefined : BACK;
}
