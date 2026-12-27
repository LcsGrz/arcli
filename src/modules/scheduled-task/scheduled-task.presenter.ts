import { formatArgentineDateTime } from '../../lib/dates/argentine-date-time';
import { InputValidationError } from '../../lib/errors/app-error';
import { attentionPanel, noticePanel } from '../../ui/components';
import { ACTIVATE_COMMAND, DEACTIVATE_COMMAND, RUN_SCHEDULED_COMMAND } from '../pending/pending-commands';

import { type ActivateOutcome, runsAlone, type TaskStatus } from './scheduled-task';

/* Cómo se cuenta que los programados salen solos, o que no. */

const NEEDS_TEXT =
  'La computadora tiene que estar prendida y con tu sesión abierta; si no, sale apenas la prendas, hasta 3 días después y en el mismo mes.';

/** Lo que se muestra antes de pedir permiso: qué deja y dónde. */
export const formatActivateQuestionAsText = ({ path, registeredAs }: TaskStatus): string =>
  attentionPanel('Que ARCLI los emita solo', [
    `Una tarea de esta computadora corre ${RUN_SCHEDULED_COMMAND} una vez por hora: emite en ARCA los que tocan ese día, sin volver a preguntarte, y te avisa con una notificación.`,
    NEEDS_TEXT,
    `Queda en ${registeredAs ? `${registeredAs}, y en ` : ''}${path}. No lleva claves ni datos tuyos.`,
    `Vale para todos los que programes. Para sacarla: ${DEACTIVATE_COMMAND}.`,
  ]);

const ACTIVATED: Readonly<Record<ActivateOutcome, string>> = {
  activated: 'Listo: desde ahora los programados salen solos.',
  unchanged: 'Los programados ya salían solos: no cambió nada.',
  updated: 'Se actualizó la tarea: los programados salen solos.',
};

export const formatActivatedAsText = (outcome: ActivateOutcome, { path }: TaskStatus, logPath: string): string =>
  noticePanel(
    [`${ACTIVATED[outcome]} ${NEEDS_TEXT}`, `La tarea: ${path}`, `Lo que hizo: ${logPath}`].join('\n'),
    outcome === 'unchanged' ? 'muted' : 'success',
  );

export const formatDeactivatedAsText = (wasThere: boolean): string =>
  noticePanel(
    wasThere
      ? `Listo: los programados ya no salen solos. Siguen guardados: ese día los emitís con ${RUN_SCHEDULED_COMMAND}.`
      : 'No había ninguna tarea: los programados no salían solos.',
    wasThere ? 'success' : 'muted',
  );

const RESULTS = { activated: 'activada', unchanged: 'sin-cambios', updated: 'actualizada' } as const;

export const serializeActivated = (
  outcome: ActivateOutcome,
  status: TaskStatus,
  logPath: string,
): Record<string, unknown> => ({
  salenSolas: runsAlone(status),
  resultado: RESULTS[outcome],
  tarea: status.path,
  registro: logPath,
});

export const serializeDeactivated = (wasThere: boolean): Record<string, unknown> => ({
  salenSolas: false,
  resultado: wasThere ? 'desactivada' : 'sin-tarea',
});

/** La tarea está, pero abre algo que ya no está. */
export const taskNotices = ({ missing }: TaskStatus): string[] =>
  missing === undefined
    ? []
    : [
        `La tarea que emite los programados abre ${missing}, que ya no está: no van a salir solos. Se arregla con ${ACTIVATE_COMMAND}.`,
      ];

/** Al pie de la lista: si salen solos y, si corrió, cuándo fue la última vez. */
export function aloneText(status: TaskStatus, lastRun: string | undefined): string {
  if (!runsAlone(status)) {
    return `No salen solos: los que tocan hoy los emitís con ${RUN_SCHEDULED_COMMAND}. Para que salgan solos: ${ACTIVATE_COMMAND}.`;
  }

  return `Salen solos ese día.${lastRun ? ` ARCLI miró por última vez el ${formatArgentineDateTime(lastRun)}.` : ''}`;
}

export const activateConfirmationError = (): InputValidationError =>
  new InputValidationError(
    'Para que los programados salgan solos sin preguntarte hace falta `--confirmar`: no se creó ninguna tarea.',
  );
