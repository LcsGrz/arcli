import { formatArgentineDateTime } from '../../lib/dates/argentine-date-time';
import { InputValidationError } from '../../lib/errors/app-error';
import { lowerFirst } from '../../lib/text/title-case';
import { attentionPanel, noticePanel } from '../../ui/components';
import { ACTIVATE_COMMAND, DEACTIVATE_COMMAND, RUN_SCHEDULED_COMMAND } from '../pending/pending-commands';

import { type ActivateOutcome, runsAlone, type TaskStatus } from './scheduled-task';
import { TASK_FIRST_HOUR } from './task-hours';
import type { TaskMemory } from './task-run';

/* Cómo se cuenta que los programados salen solos, o que no. */

const NEEDS_TEXT =
  'La computadora tiene que estar prendida y con tu sesión abierta; si no, sale apenas la prendas, hasta 3 días después y en el mismo mes.';

/** Los que ya tocan, si hay: salen en la vuelta que sigue, que es a lo sumo en una hora. */
const dueText = (due: number): string[] =>
  due === 0
    ? []
    : [
        `Hay ${due === 1 ? '1 que ya toca: sale' : `${due} que ya tocan: salen`} en la próxima hora, desde las ${TASK_FIRST_HOUR}.`,
      ];

/** Lo que se muestra antes de pedir permiso: qué deja, dónde y cuántos ya tocan (`due`). */
export const formatActivateQuestionAsText = ({ path, registeredAs }: TaskStatus, due: number): string =>
  attentionPanel('Que ARCLI los emita solo', [
    `Una tarea de esta computadora corre ${RUN_SCHEDULED_COMMAND} una vez por hora, desde las ${TASK_FIRST_HOUR}: emite en ARCA los que tocan ese día, sin volver a preguntarte, y te avisa con una notificación.`,
    ...dueText(due),
    NEEDS_TEXT,
    `Queda en ${registeredAs ? `${registeredAs}, y en ` : ''}${path}. No lleva claves ni datos tuyos.`,
    `Vale para todos los que programes. Para sacarla: ${DEACTIVATE_COMMAND}.`,
  ]);

const ACTIVATED: Readonly<Record<ActivateOutcome, string>> = {
  activated: 'Listo: desde ahora los programados salen solos.',
  unchanged: 'Los programados ya salían solos: no cambió nada.',
  updated: 'Se actualizó la tarea: los programados salen solos.',
};

export const formatActivatedAsText = (
  outcome: ActivateOutcome,
  { path }: TaskStatus,
  { due, logPath }: { readonly due: number; readonly logPath: string },
): string =>
  noticePanel(
    [`${ACTIVATED[outcome]} ${NEEDS_TEXT}`, ...dueText(due), `La tarea: ${path}`, `Lo que hizo: ${logPath}`].join('\n'),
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

/** Dijeron que sí a que salgan solos y no van a salir: la tarea no está, o abre algo que ya no está. */
export function taskNotices({ active, allowed, missing }: TaskStatus): string[] {
  const problem =
    missing === undefined ? (allowed && !active ? 'no está activa' : undefined) : `abre ${missing}, que ya no está`;

  return problem
    ? [`La tarea que emite los programados ${problem}: no van a salir solos. Se arregla con ${ACTIVATE_COMMAND}.`]
    : [];
}

/** Por qué la última vuelta no pudo emitir alguno, hasta que una sale bien. Sin la tarea no hay vuelta que esperar. */
export const lastRunNotices = (
  { allowed }: TaskStatus,
  memory: Pick<TaskMemory, 'fallas' | 'ultimaVez'> | undefined,
): string[] =>
  allowed && memory
    ? memory.fallas.map(
        (text) =>
          `Cuando ARCLI miró por última vez, el ${formatArgentineDateTime(memory.ultimaVez)}, ${lowerFirst(text)}`,
      )
    : [];

/** Al pie de la lista: si salen solos y, si corrió, cuándo fue la última vez. `activate`: cómo se activa ahí. */
export function aloneText(status: TaskStatus, lastRun: string | undefined, activate = `: ${ACTIVATE_COMMAND}`): string {
  if (!runsAlone(status)) {
    return `No salen solos: los que tocan hoy los emitís con ${RUN_SCHEDULED_COMMAND}. Para que salgan solos${activate}.`;
  }

  return `Salen solos ese día, desde las ${TASK_FIRST_HOUR}.${lastRun ? ` ARCLI miró por última vez el ${formatArgentineDateTime(lastRun)}.` : ''}`;
}

export const activateConfirmationError = (): InputValidationError =>
  new InputValidationError(
    'Para que los programados salgan solos sin preguntarte hace falta `--confirmar`: no se creó ninguna tarea.',
  );
