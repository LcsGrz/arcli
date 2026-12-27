import { arcaDateToInstant, isoDateToArcaDate } from '../lib/dates/arca-date';
import { runIssuer } from '../lib/identity/run-issuer';
import { exportCertificateView } from '../modules/config/certificate-expiry';
import type { ArcliEnvironment } from '../modules/config/config.schemas';
import { toLocalDataAppError } from '../modules/local-data/local-data-app-errors';
import type { NewPending, StoredPending } from '../modules/pending/pending-store';
import {
  certificateBeforeDayNotice,
  formatScheduledAsSavedText,
  formatScheduleQuestionAsText,
  notAloneNotice,
  serializeScheduled,
} from '../modules/pending/scheduled.presenter';
import { attentionNoticesPanel, noticePanel, writeTerminalError, writeTerminalJson, writeTerminalOutput } from '../ui';

import { type CliArcaRuntime, loadArcaRuntime } from './arca-runtime';
import { confirmBelow } from './confirm-below';
import { EmissionCancelledError } from './emission-cancelled';
import { formatScheduleQuestion } from './emission-texts';
import { equivalentCommandPanel } from './interactive/equivalent-command-panel';
import { isPromptCancellation } from './interactive/prompts';
import { isInteractiveTerminal } from './interactive-terminal';
import { openLocalPendings } from './local-records';
import { aloneState, currentScheduledTask, settleTaskAfterScheduling } from './scheduled-task';

/** El aviso, si el certificado va a estar vencido el día de `pending`. Sin poder leerlo, nada: lo dice quien lo use. */
export function certificateNotices(
  environment: ArcliEnvironment,
  { contexto, servicio }: Pick<StoredPending, 'contexto' | 'servicio'>,
): string[] {
  const para = contexto?.programada?.para;

  if (para === undefined) {
    return [];
  }

  try {
    const runtime = loadArcaRuntime({ [environment]: true }, arcaDateToInstant(isoDateToArcaDate(para)));
    const { certificateExpiry } = servicio === 'wsfex' ? exportCertificateView(runtime) : runtime;

    return certificateExpiry?.expired ? [certificateBeforeDayNotice(certificateExpiry, para)] : [];
  } catch {
    return [];
  }
}

/** La vista previa del día en que sale y los avisos de su certificado, que devuelve: con `--json` van en `avisos`. */
export function showScheduledPreview(
  pending: Pick<StoredPending, 'contexto' | 'servicio'>,
  preview: { readonly text: () => string },
  { environment, outputJson }: Pick<CliArcaRuntime, 'environment' | 'outputJson'>,
): readonly string[] {
  const notices = certificateNotices(environment, pending);

  if (!outputJson) {
    writeTerminalOutput(preview.text());

    if (notices.length > 0) {
      writeTerminalError(() => attentionNoticesPanel('Avisos', notices));
    }
  }

  return notices;
}

/**
 * `--programar`, igual en A, B, C, FCE, recibos y la E: muestra la vista previa del día en que sale, pregunta si nadie lo
 * aprobó con `--emitir` y lo guarda. No emite nada.
 */
export async function scheduleVoucher<A = never>(options: {
  /** En el asistente, la pregunta: con lo que devuelve que no sea sí o no (Esc), no se guarda ni se dice nada. */
  readonly ask?: (panel: string, question: string) => Promise<A | boolean>;
  readonly asks: boolean;
  /** El comando equivalente del asistente, entre la vista previa y la pregunta. */
  readonly command?: string | undefined;
  /** Apenas quedó guardado: lo que falle después ya no lo deshace. */
  readonly onSaved?: () => void;
  readonly pending: NewPending;
  /** La vista previa: en texto se escribe, y en el `--json` va en `vistaPrevia`. */
  readonly preview: {
    readonly json: () => unknown;
    readonly text: () => string;
    readonly warnings: readonly string[] | undefined;
  };
  readonly runtime: CliArcaRuntime;
}): Promise<A | undefined> {
  const { asks, command, pending, preview, runtime } = options;
  const { environment, outputJson } = runtime;
  const notices = showScheduledPreview(pending, preview, runtime);

  if (!outputJson && command !== undefined) {
    writeTerminalOutput(equivalentCommandPanel(command));
  }

  // Con `--json` o sin terminal no se pregunta ni se crea: solo se dice si sale solo.
  const canAsk = !outputJson && isInteractiveTerminal();
  const task = currentScheduledTask();
  const alone = aloneState(task, canAsk);
  // Lo que se decide o se arregla después de guardarlo se dice ahí.
  const runsAlone = alone === 'yes' ? true : alone === 'no' ? false : undefined;

  if (asks) {
    const panel = formatScheduleQuestionAsText(pending, runsAlone);
    const question = formatScheduleQuestion(environment);
    const answer = await (options.ask ?? askToSchedule)(panel, question);

    if (answer !== true) {
      if (answer !== false) {
        return answer;
      }

      writeTerminalOutput(noticePanel('No se programó nada.', 'muted'));

      return undefined;
    }
  }

  const pendings = openLocalPendings(runtime);
  const stored = await pendings.store.create(pending).catch((error: unknown) => {
    throw toLocalDataAppError(error, 'read', { base: 'pendientes', environment });
  });

  options.onSaved?.();

  const issuer = {
    alias: runIssuer()?.alias,
    cuit: String(runtime.cuit),
    name: runtime.config.emisor.razonSocial,
  };
  const scheduled = { environment, issuer, pending: stored };

  if (outputJson) {
    writeTerminalJson({
      ...serializeScheduled(scheduled),
      vistaPrevia: preview.json(),
      avisos: [...notices, ...(runsAlone ? [] : [notAloneNotice(scheduled)]), ...(preview.warnings ?? [])],
    });
  } else {
    writeTerminalOutput(formatScheduledAsSavedText(scheduled, runsAlone));
  }

  await pendings.writeNotices();

  if (canAsk) {
    await settleTaskAfterScheduling(task, alone);
  }

  return undefined;
}

export const SCHEDULE_YES_LABEL = 'Sí, programarlo';

/** Con Ctrl+C, el error de siempre: no se guardó nada. */
export async function askToSchedule(
  panel: string,
  question: string,
  yesLabel = SCHEDULE_YES_LABEL,
  noLabel = 'No',
): Promise<boolean> {
  try {
    return await confirmBelow(panel, question, yesLabel, noLabel);
  } catch (error) {
    throw isPromptCancellation(error) ? new EmissionCancelledError() : error;
  }
}
