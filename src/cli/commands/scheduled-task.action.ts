import {
  activateConfirmationError,
  formatActivatedAsText,
  formatActivateQuestionAsText,
  formatDeactivatedAsText,
  serializeActivated,
  serializeDeactivated,
} from '../../modules/scheduled-task/scheduled-task.presenter';
import { taskLogPath } from '../../services/files/task-run-files';
import { writeCommandOutput } from '../command-output';
import { confirmUnless } from '../confirm-below';
import { isInteractiveTerminal } from '../interactive-terminal';
import { countAboutToRun, currentScheduledTask, taskFolder } from '../scheduled-task';

/* `arcli programadas activar` y `desactivar`: la tarea del sistema que corre `programadas correr`. */

/**
 * Lo que se pregunta antes de activarla (también en el asistente). Una que ya está permitida se pone al día sin volver a
 * preguntar, y donde no se puede, se dice antes: ahí no hay pregunta.
 */
export async function activationQuestion(): Promise<
  [panel: string, message: string, yes: string, no: string] | undefined
> {
  const task = currentScheduledTask();

  if (task.status().active || !task.canActivate()) {
    return undefined;
  }

  return [
    formatActivateQuestionAsText(task.status(), await countAboutToRun()),
    '¿Activamos que salgan solos?',
    'Sí, que salgan solos',
    'No',
  ];
}

export async function activateScheduledTask(confirmed: boolean, json: boolean): Promise<void> {
  const task = currentScheduledTask();
  const question = await activationQuestion();

  if (question) {
    await confirmUnless(
      { canAsk: !json && isInteractiveTerminal(), confirmed },
      ...question,
      activateConfirmationError,
    );
  }

  const outcome = await task.activate();
  const status = task.status();
  const logPath = taskLogPath(taskFolder());
  const due = json ? 0 : await countAboutToRun();

  writeCommandOutput(json, {
    json: () => serializeActivated(outcome, status, logPath),
    text: () => formatActivatedAsText(outcome, status, { due, logPath }),
  });
}

export async function deactivateScheduledTask(json: boolean): Promise<void> {
  const wasThere = await currentScheduledTask().deactivate();

  writeCommandOutput(json, {
    json: () => serializeDeactivated(wasThere),
    text: () => formatDeactivatedAsText(wasThere),
  });
}
