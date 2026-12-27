import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { serializeError } from '../lib/errors/serialize-error';
import { arcliEnvironmentSchema } from '../modules/config/config.schemas';
import { ACTIVATE_COMMAND } from '../modules/pending/pending-commands';
import { aboutToRun } from '../modules/pending/scheduled';
import { openScheduledTask, runsAlone, type ScheduledTask } from '../modules/scheduled-task/scheduled-task';
import {
  formatActivatedAsText,
  formatActivateQuestionAsText,
  taskNotices,
} from '../modules/scheduled-task/scheduled-task.presenter';
import { taskLogPath } from '../services/files/task-run-files';
import { installedArcli } from '../services/process/installed-arcli';
import { openTaskSystem } from '../services/process/task-system';
import { systemClock } from '../services/time/system-clock';
import { attentionNoticesPanel, noticePanel, writeTerminalError, writeTerminalOutput } from '../ui';

import { outputState, settleOutput } from './closed-output';
import { allIssuers } from './config-service';
import { confirmBelow } from './confirm-below';
import { customDataDirectory, dataDirectory, dataDirectoryEnvironment } from './data-directory';
import { isPromptCancellation } from './interactive/prompts';
import { openLocalPendings } from './local-records';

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

/**
 * Cuántos emite la próxima vuelta de la tarea, de todos los CUIT y entornos. Es para decirlo: los que no se pueden leer no
 * se cuentan, y lo dice quien los use.
 */
export async function countAboutToRun(): Promise<number> {
  let total = 0;

  try {
    for (const { cuit } of allIssuers()) {
      for (const environment of arcliEnvironmentSchema.options) {
        const pendings = openLocalPendings({ cuit: Number(cuit), environment }, { singleAttempt: true });
        const scheduled = await pendings.store.listScheduled().catch(() => []);

        total += aboutToRun(scheduled, systemClock.now()).length;
        await pendings.writeNotices();
      }
    }
  } catch {
    // Sin CUIT en la config no hay ninguno.
  }

  return total;
}

/**
 * Si dijeron que sí a que salgan solos y no van a salir, para avisarlo fuera de `arcli programadas`. A quien no lo permitió
 * no se le corre ningún programa. Nunca falla: es un aviso.
 */
export function currentTaskNotices(): readonly string[] {
  try {
    return taskNotices(currentScheduledTask().status());
  } catch {
    return [];
  }
}

/** El de `currentTaskNotices` después de emitir, en stderr: también con `--json`, después del JSON. */
export async function writeTaskNotices(): Promise<void> {
  const notices = currentTaskNotices();

  if (notices.length === 0) {
    return;
  }

  await settleOutput('stdout');

  if (!outputState.failures.has('stdout')) {
    writeTerminalError(() => attentionNoticesPanel('Avisos', notices));
  }
}

/**
 * Si la que se programa ahora va a salir sola: `ask`, todavía no se preguntó y se puede; `repair`, ya lo permitieron y la
 * tarea abre algo que no está, y se arregla después de guardarla.
 */
export type AloneState = 'ask' | 'no' | 'repair' | 'yes';

export function aloneState(task: ScheduledTask, canAsk: boolean): AloneState {
  const status = task.status();

  if (runsAlone(status)) {
    return 'yes';
  }

  if (!canAsk || !task.canActivate()) {
    return 'no';
  }

  return status.active ? 'repair' : task.answered() ? 'no' : 'ask';
}

/** Deja la tarea y lo muestra. Lo programado ya está guardado: si no se pudo, se dice y no cambia cómo termina el comando. */
async function activateAfterScheduling(task: ScheduledTask, how: 'activate' | 'refresh'): Promise<void> {
  try {
    const outcome = await task[how]();

    if (outcome !== 'unchanged') {
      const logPath = taskLogPath(taskFolder());

      writeTerminalOutput(formatActivatedAsText(outcome, task.status(), { due: await countAboutToRun(), logPath }));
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
    // Uno que no la puede dejar (el código fuente, npx) no toca la que ya está.
    if (state !== 'no' && task.canActivate()) {
      await activateAfterScheduling(task, 'refresh');
    }

    return;
  }

  let accepted: boolean;

  try {
    accepted = await confirmBelow(
      formatActivateQuestionAsText(task.status(), await countAboutToRun()),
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
    await activateAfterScheduling(task, 'activate');
  } else {
    task.decline();
    writeTerminalOutput(noticePanel(`No sale solo. Si cambiás de idea: ${ACTIVATE_COMMAND}.`, 'muted'));
  }
}
