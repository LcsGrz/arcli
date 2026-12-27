import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { serializeError } from '../lib/errors/serialize-error';
import { ACTIVATE_COMMAND } from '../modules/pending/pending-commands';
import { openScheduledTask, runsAlone, type ScheduledTask } from '../modules/scheduled-task/scheduled-task';
import {
  formatActivatedAsText,
  formatActivateQuestionAsText,
} from '../modules/scheduled-task/scheduled-task.presenter';
import { taskLogPath } from '../services/files/task-run-files';
import { installedArcli } from '../services/process/installed-arcli';
import { openTaskSystem } from '../services/process/task-system';
import { attentionNoticesPanel, noticePanel, writeTerminalError, writeTerminalOutput } from '../ui';

import { confirmBelow } from './confirm-below';
import { customDataDirectory, dataDirectory, dataDirectoryEnvironment } from './data-directory';
import { isPromptCancellation } from './interactive/prompts';

/** Donde queda lo de la tarea. */
export const taskFolder = (): string => join(dataDirectory(), 'programadas');

/** La tarea de este usuario y esta carpeta de datos: la de `ARCLI_CONFIG_DIR` es otra, y no pisa a la de siempre. */
export function currentScheduledTask(): ScheduledTask {
  const custom = customDataDirectory();

  return openScheduledTask({
    arcli: installedArcli(),
    environment: dataDirectoryEnvironment(),
    folder: taskFolder(),
    suffix: custom === undefined ? '' : `-${createHash('sha256').update(custom).digest('hex').slice(0, 8)}`,
    system: openTaskSystem(),
  });
}

/** Si la que se programa ahora va a salir sola: `ask`, todavía no se preguntó y se puede. */
export type AloneState = 'ask' | 'no' | 'yes';

export function aloneState(task: ScheduledTask, canAsk: boolean): AloneState {
  if (runsAlone(task.status())) {
    return 'yes';
  }

  return canAsk && !task.answered() && task.canActivate() ? 'ask' : 'no';
}

/** Deja la tarea y lo muestra. Lo programado ya está guardado: si no se pudo, se dice y no cambia cómo termina el comando. */
async function activateAfterScheduling(task: ScheduledTask): Promise<void> {
  try {
    const outcome = await task.activate();

    if (outcome !== 'unchanged') {
      writeTerminalOutput(formatActivatedAsText(outcome, task.status(), taskLogPath(taskFolder())));
    }
  } catch (error) {
    const { error: message, sugerencia } = serializeError(error);

    writeTerminalError(() => attentionNoticesPanel('Avisos', [[message, sugerencia].filter(Boolean).join(' ')]));
  }
}

/**
 * Después de programar en una terminal: la primera vez pregunta si salen solos, y si ya se permitió pone al día una tarea
 * que abre un ARCLI de otro lugar. Sin terminal no se llama.
 */
export async function settleTaskAfterScheduling(task: ScheduledTask, state: AloneState): Promise<void> {
  if (state !== 'ask') {
    if (task.status().active) {
      await activateAfterScheduling(task);
    }

    return;
  }

  let accepted: boolean;

  try {
    accepted = await confirmBelow(
      formatActivateQuestionAsText(task.status()),
      '¿Querés que ARCLI lo emita solo ese día?',
      'Sí, que salga solo',
      'No, lo corro yo',
    );
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }

    // Ctrl+C no es una respuesta: se pregunta la próxima.
    writeTerminalOutput(noticePanel(`Quedó programado, pero no sale solo. Para que salga solo: ${ACTIVATE_COMMAND}.`));

    return;
  }

  if (accepted) {
    await activateAfterScheduling(task);
  } else {
    task.decline();
    writeTerminalOutput(noticePanel(`No sale solo. Si cambiás de idea: ${ACTIVATE_COMMAND}.`, 'muted'));
  }
}
