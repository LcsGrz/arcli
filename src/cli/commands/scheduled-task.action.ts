import type { Command } from 'commander';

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
import { resolveOutputJson } from '../output-json';
import { currentScheduledTask, taskFolder } from '../scheduled-task';

/* `arcli programadas activar` y `desactivar`: la tarea del sistema que corre `programadas correr`. */

export async function activateScheduledTask(confirmed: boolean, command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const task = currentScheduledTask();

  // Una que ya está permitida se pone al día sin volver a preguntar. Donde no se puede, se dice antes de preguntar.
  if (!task.status().active && task.canActivate()) {
    await confirmUnless(
      { canAsk: !json && isInteractiveTerminal(), confirmed },
      formatActivateQuestionAsText(task.status()),
      '¿Activamos que salgan solos?',
      'Sí, que salgan solos',
      'No',
      activateConfirmationError,
    );
  }

  const outcome = await task.activate();
  const status = task.status();
  const logPath = taskLogPath(taskFolder());

  writeCommandOutput(json, {
    json: () => serializeActivated(outcome, status, logPath),
    text: () => formatActivatedAsText(outcome, status, logPath),
  });
}

export async function deactivateScheduledTask(command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const wasThere = await currentScheduledTask().deactivate();

  writeCommandOutput(json, {
    json: () => serializeDeactivated(wasThere),
    text: () => formatDeactivatedAsText(wasThere),
  });
}
