import { formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { RELATIVE_DAY_WORDS_TEXT } from '../../lib/dates/date-input-text';
import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { AppError } from '../../lib/errors/app-error';
import { errorText } from '../../lib/files/file-error';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { isNote } from '../../modules/catalog/voucher-kind-map';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { voucherEmailFlags, type VoucherEmailInput } from '../../modules/email/email-request';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { BACK, type Back, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import type { NewPending } from '../../modules/pending/pending-store';
import { MONTHLY } from '../../modules/pending/scheduled-series';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, writeTerminalOutput, writeTerminalRaw } from '../../ui';
import type { CliArcaRuntime } from '../arca-runtime';
import { readScheduleDay } from '../commands/schedule-flag';
import { REPEAT_FLAG, SCHEDULE_FLAG } from '../commands/schedule-flag.texts';
import { configToEmail } from '../commands/scheduled-email';
import { isPromptCancellation } from '../prompt-cancellation';
import { SCHEDULE_YES_LABEL, scheduleVoucher } from '../schedule';

import { actionChoice } from './action-choice';
import { copyCommandKey } from './copy-command-key';
import { chooseOne, chooseStep } from './prompts';
import { askRecipients, type EmailRecipientRef } from './send-email';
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
  /** El comprobante como sale ese día (`yyyymmdd`), con su email si va: lo que se muestra y lo que se guarda. */
  readonly prepare: (
    day: string,
    repeats: boolean,
    to: readonly string[] | undefined,
  ) => Promise<{ readonly pending: NewPending; readonly previewed: P }>;
  /** A quién se le factura y el email que ya traía (el de un archivo). */
  readonly recipient: () => Promise<{ readonly client: EmailRecipientRef; readonly written?: readonly string[] }>;
  readonly runtime: CliArcaRuntime;
}

interface ScheduleOptions<P> {
  /** El de la emisión, sin `--programar`. Sin él (un archivo editado), no se muestra. */
  readonly equivalentCommand: (() => string) | undefined;
  readonly format: (previewed: P) => string;
  readonly schedule: ClosingSchedule<P>;
  readonly voucherKind: Parameters<typeof isNote>[0];
}

export interface ScheduleState {
  /** `dd/mm/aaaa`. */
  readonly day?: string;
  readonly repeats?: boolean;
  /** Se manda por email cuando salga. */
  readonly sends?: boolean;
  readonly to?: readonly string[];
}

/** La entrada con lo elegido sobre el email: con direcciones lleva su PDF; sin ellas, se saca el que traía. */
export function withEmail<I extends VoucherEmailInput & { readonly pdf?: boolean }>(
  input: I,
  to: readonly string[] | undefined,
): I {
  if (to) {
    return { ...input, email: to, pdf: true };
  }

  return input.email ? { ...input, email: undefined, emailSubject: undefined, pdf: undefined } : input;
}

/** La config lista para mandar, completando lo que falte; `undefined` si no se completa, y se dice. */
async function readyToEmail(runtime: CliArcaRuntime): Promise<ArcliConfig | undefined> {
  try {
    // La lista vacía solo dice que se pide email: a quién se pregunta después.
    return await configToEmail(runtime, { email: [] }, 'volver');
  } catch (error) {
    if (isPromptCancellation(error)) {
      throw error;
    }

    const code = error instanceof AppError ? error.code : undefined;
    const missing =
      code === 'PDF_ISSUER_INCOMPLETE'
        ? 'completar tus datos (el email lleva el PDF)'
        : code === 'EMAIL_NOT_CONFIGURED'
          ? 'configurar tu email'
          : undefined;

    if (missing) {
      writeTerminalOutput(
        noticePanel(`Para mandarlo hay que ${missing}. Elegí "No" para programarlo sin email.`, 'warning'),
      );
    } else {
      await showAssistantError(error);
    }

    return undefined;
  }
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

/** "¿Se lo mandamos?" y a quién, con lo mismo que se pregunta al mandar uno recién emitido. */
export function emailSteps({
  recipient,
  runtime,
}: Pick<ClosingSchedule<unknown>, 'recipient' | 'runtime'>): Array<WizardStep<ScheduleState>> {
  return [
    {
      name: 'email',
      run: async (_state, { previous }) => {
        const sends = await chooseStep(
          '¿Se lo mandamos por email cuando salga?',
          [actionChoice('cross', 'No', false), actionChoice('check', 'Sí', true)],
          previous?.sends ?? Boolean((await recipient()).written),
        );

        return sends === BACK ? BACK : { sends };
      },
    },
    {
      name: 'direccion',
      run: async (_state, { previous }) => {
        const config = await readyToEmail(runtime);

        if (!config) {
          return BACK;
        }

        const { client, written } = await recipient();
        const to = await askRecipients(config, client, runtime.environment, {
          escapeLabel: 'volver',
          written: previous?.to ?? written,
        });

        return to === BACK ? BACK : { to };
      },
      skip: ({ sends }) => !sends,
    },
  ];
}

/** "¿Qué día sale?": hoy o un día posterior. */
export const dayStep = (): WizardStep<ScheduleState> =>
  dateStep<ScheduleState>({
    date: fieldLens('day'),
    inputHelp: DAY_WORDS_TEXT,
    message: `¿Qué día sale?`,
    name: 'dia',
    validate: () => validateDay,
  });

export const REPEAT_QUESTION = '¿Se repite?';

export const REPEAT_CHOICES = [
  { name: 'Solo una vez', value: false },
  { name: 'Todos los meses', value: true },
];

function scheduleSteps<P>(schedule: ClosingSchedule<P>, repeatable: boolean): Array<WizardStep<ScheduleState>> {
  return [
    dayStep(),
    {
      name: 'repite',
      run: async (_state, { previous }) => {
        let marked = previous?.repeats ?? false;

        for (;;) {
          const repeats = await chooseStep(REPEAT_QUESTION, REPEAT_CHOICES, marked);

          if (repeats === BACK) {
            return BACK;
          }

          // Lo que no va con lo elegido se dice acá y se vuelve a preguntar.
          const rejected = await rejectionOf(() => schedule.assert(repeats));

          if (!rejected) {
            return { repeats };
          }

          await showAssistantError(rejected);
          marked = repeats;
        }
      },
      skip: () => !repeatable,
    },
    ...emailSteps(schedule),
  ];
}

/** "No" en "¿Lo programamos?": se vuelve a "¿Emitimos?". */
const DECLINED = 'no';

type Answer = Back | typeof DECLINED;

/** El panel y "Sí" o "No", con el cursor en "No". Esc vuelve a la pregunta anterior. */
export function askToSave<N>(
  command: (() => string) | undefined,
  { no, noLabel, yesLabel }: { readonly no: N; readonly noLabel: string; readonly yesLabel: string },
) {
  return (panel: string, question: string): Promise<Back | N | true> => {
    writeTerminalRaw(`\n${panel}\n`);

    return chooseOne<Back | N | true>(
      question,
      [actionChoice('check', yesLabel, true), actionChoice('cross', noLabel, no)],
      no,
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

  // En moneda extranjera sin la cotización escrita, donde se puede elegir, no va una sola vez, pero sí todos los meses.
  const rejected = await rejectionOf(() => schedule.assert(false));
  const repeatable = !isNote(voucherKind);

  if (rejected && (!repeatable || (await rejectionOf(() => schedule.assert(true))))) {
    await showAssistantError(rejected);

    return BACK;
  }

  let isSaved = false;
  let isDeclined = false;
  const state = await runWizard<ScheduleState>(scheduleSteps(schedule, repeatable), {}, undefined, {
    confirm: async ({ day, repeats = false, sends, to: answered }) => {
      const date = readScheduleDay(requireStepValue(day, 'day'), systemClock.now());
      const to = sends ? requireStepValue(answered, 'to') : undefined;
      // El "email" de un archivo no se saca con un flag: sin email, ningún comando diría lo mismo.
      const isExpressible = to !== undefined || (await schedule.recipient()).written === undefined;
      const command =
        equivalentCommand && isExpressible
          ? () =>
              [
                equivalentCommand(),
                SCHEDULE_FLAG,
                formatArcaDateAsArgentineDate(date),
                ...(repeats ? [REPEAT_FLAG, MONTHLY] : []),
                ...(to ? [formatShellCommand(voucherEmailFlags({ email: to }), process.platform)] : []),
              ].join(' ')
          : undefined;

      try {
        const prepared = await schedule.prepare(date, repeats, to);
        const answer = await scheduleVoucher<Answer>({
          ask: askToSave<typeof DECLINED>(command, { no: DECLINED, noLabel: 'No', yesLabel: SCHEDULE_YES_LABEL }),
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
