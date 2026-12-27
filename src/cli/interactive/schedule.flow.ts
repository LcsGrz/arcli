import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { errorText } from '../../lib/files/file-error';
import { isNote } from '../../modules/catalog/voucher-kind-map';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { BACK, type Back, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import type { NewPending } from '../../modules/pending/pending-store';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalRaw } from '../../ui';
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
  /** Tira lo que `--programar` rechaza, con el texto del comando; con `repeats`, también lo de `--repetir`. */
  readonly assert: (previewed: P, repeats: boolean) => void;
  /** El comprobante como sale ese día (`yyyymmdd`): lo que se muestra y lo que se guarda. */
  readonly prepare: (day: string, repeats: boolean) => Promise<{ readonly pending: NewPending; readonly previewed: P }>;
  readonly runtime: CliArcaRuntime;
}

interface ScheduleOptions<P> {
  /** El de la emisión, sin `--programar`. Sin él (un archivo editado), no se muestra. */
  readonly equivalentCommand: (() => string) | undefined;
  readonly format: (previewed: P) => string;
  /** El comprobante de `previewed`, para saber si es una nota: no se repite. */
  readonly previewed: P;
  readonly schedule: ClosingSchedule<P>;
  readonly voucherKind: Parameters<typeof isNote>[0];
}

interface ScheduleState {
  /** `dd/mm/aaaa`. */
  readonly day?: string;
  readonly repeats?: boolean;
}

function admits(run: () => void): boolean {
  try {
    run();

    return true;
  } catch {
    return false;
  }
}

const dayOf = (value: string): string => readScheduleDay(value, systemClock.now());

function scheduleSteps(canRepeat: boolean): Array<WizardStep<ScheduleState>> {
  return [
    dateStep<ScheduleState>({
      date: fieldLens('day'),
      message: `¿Qué día sale?`,
      name: 'dia',
      validate: () => (value) => {
        try {
          dayOf(value);

          return true;
        } catch (error) {
          return errorText(error);
        }
      },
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
      skip: () => !canRepeat,
    },
  ];
}

/** "Sí, programarlo" o "No", con el cursor en "No". Esc vuelve a la pregunta anterior. */
function askToSchedule(command: (() => string) | undefined) {
  return (panel: string, question: string): Promise<Back | boolean> => {
    writeTerminalRaw(`\n${panel}\n`);

    return chooseOne<Back | boolean>(
      question,
      [actionChoice('check', SCHEDULE_YES_LABEL, true), actionChoice('cross', 'No', false)],
      false,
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
 * Qué día, si se repite, la vista previa de ese día y la confirmación. BACK (Esc en la primera pregunta, o algo que
 * `--programar` no admite) vuelve a "¿Emitimos?" sin tocar la factura. Si no, quedó programado o se dijo que no.
 */
export async function scheduleFromAssistant<P>(options: ScheduleOptions<P>): Promise<Back | undefined> {
  const { equivalentCommand, format, previewed, schedule, voucherKind } = options;

  try {
    schedule.assert(previewed, false);
  } catch (error) {
    await showAssistantError(error);

    return BACK;
  }

  const canRepeat = !isNote(voucherKind) && admits(() => schedule.assert(previewed, true));
  const state = await runWizard<ScheduleState>(scheduleSteps(canRepeat), {}, undefined, {
    confirm: async ({ day, repeats = false }) => {
      const date = dayOf(requireStepValue(day, 'day'));
      const command =
        equivalentCommand &&
        (() =>
          `${equivalentCommand()} ${SCHEDULE_FLAG} ${formatArcaDateAsArgentineDate(date)}${repeats ? ` ${REPEAT_FLAG} mensual` : ''}`);

      try {
        const prepared = await schedule.prepare(date, repeats);
        const answer = await scheduleVoucher<Back>({
          ask: askToSchedule(command),
          asks: true,
          command: command?.(),
          pending: prepared.pending,
          preview: {
            json: () => ({}),
            text: () => format(prepared.previewed),
            // Van en la vista previa: esto es para el `--json`.
            warnings: undefined,
          },
          runtime: { ...schedule.runtime, outputJson: false },
        });

        return answer;
      } catch (error) {
        if (isPromptCancellation(error)) {
          throw error;
        }

        // Una fecha que no va con ese comprobante, o ARCA que no contesta: se vuelve sin perder nada.
        await showAssistantError(error);

        return BACK;
      }
    },
  });

  return state ? undefined : BACK;
}
