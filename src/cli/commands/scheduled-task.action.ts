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

export async function activateScheduledTask(confirmed: boolean, json: boolean): Promise<void> {
  const task = currentScheduledTask();

  // Una que ya está permitida se pone al día sin volver a preguntar. Donde no se puede, se dice antes de preguntar.
  if (!task.status().active && task.canActivate()) {
    await confirmUnless(
      { canAsk: !json && isInteractiveTerminal(), confirmed },
      formatActivateQuestionAsText(task.status(), await countAboutToRun()),
      '¿Activamos que salgan solos?',
      'Sí, que salgan solos',
      'No',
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
