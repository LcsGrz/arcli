import type { BindRun, ScheduledRun } from '../modules/pending/scheduled.presenter';
import { TASK_VARIABLE } from '../modules/scheduled-task/scheduled-task';
import { reportFailedTaskRun, reportTaskRun } from '../modules/scheduled-task/task-run';
import { readTaskMemory, saveTaskRun } from '../services/files/task-run-files';
import { notify } from '../services/process/notifier';
import { systemClock } from '../services/time/system-clock';

import { allIssuers } from './config-service';
import { ResentSignalError } from './interruption';
import { taskFolder } from './scheduled-task';

/** Una vuelta de `programadas correr` hecha por la tarea del sistema: queda en el registro y avisa con una notificación. */
export interface TaskRun {
  /** La vuelta falló entera. Después de `done`, nada. */
  failed(error: unknown): Promise<void>;
  /** Lo que pasó con cada CUIT; `bind`: con los comandos de los textos para el suyo. Nunca falla: no cambia el resultado ni el código de salida. */
  done(runs: readonly ScheduledRun[], bind: BindRun): Promise<void>;
}

/** `undefined` si lo corre la persona, que ve el resultado en la terminal. */
export function openTaskRun(): TaskRun | undefined {
  if (process.env[TASK_VARIABLE] !== '1') {
    return undefined;
  }

  let isReported = false;

  async function report(build: () => ReturnType<typeof reportTaskRun>): Promise<void> {
    if (isReported) {
      return;
    }

    isReported = true;

    try {
      const { log, memory, notification } = build();

      // Antes de avisar: si no se puede guardar que ya se avisó, igual se avisa.
      try {
        saveTaskRun(taskFolder(), memory, log);
      } catch {
        // Disco lleno o sin permiso: lo emitido ya está guardado aparte.
      }

      if (notification !== undefined) {
        await notify('ARCLI', notification);
      }
    } catch {
      // Avisar no puede cambiar lo que pasó.
    }
  }

  const context = () => ({ memory: readTaskMemory(taskFolder()), now: systemClock.now() });

  return {
    done: (runs, bind) =>
      report(() => reportTaskRun(runs, { ...context(), bind, hasManyIssuers: allIssuers().length > 1 })),
    async failed(error) {
      // El sistema la cortó: el proceso termina ya, y la próxima vuelta sigue.
      if (!(error instanceof ResentSignalError)) {
        await report(() => reportFailedTaskRun(error, context()));
      }
    },
  };
}
