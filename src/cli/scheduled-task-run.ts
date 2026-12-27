import type { BindRun, ScheduledRun } from '../modules/pending/scheduled.presenter';
import { TASK_VARIABLE } from '../modules/scheduled-task/scheduled-task';
import { reportFailedTaskRun, reportTaskRun, type TaskMemory } from '../modules/scheduled-task/task-run';
import { readTaskMemory, saveTaskRun } from '../services/files/task-run-files';
import { notify } from '../services/process/notifier';
import { systemClock } from '../services/time/system-clock';

import { allIssuers } from './config-service';
import { ResentSignalError } from './interruption';
import { taskFolder } from './scheduled-task';

/** Una vuelta de `programadas correr` hecha por la tarea del sistema: queda en el registro y avisa con una notificación. */
export interface TaskRun {
  /** Antes de mandar los emails: lo emitido ya queda en el registro, por si se corta. Avisar, recién en `done`. */
  issued(runs: readonly ScheduledRun[], bind: BindRun): void;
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
  let context: { readonly memory: TaskMemory | undefined; readonly now: Date } | undefined;
  /** Los renglones que ya están en el registro: `done` suma solo los que faltan. */
  const logged = new Set<string>();

  /** La misma en toda la vuelta: con otra hora o memoria, los renglones de `issued` serían otros en `done`. */
  const contextOf = () => (context ??= { memory: readTaskMemory(taskFolder()), now: systemClock.now() });

  function save(memory: TaskMemory, log: readonly string[]): void {
    try {
      saveTaskRun(
        taskFolder(),
        memory,
        log.filter((line) => !logged.has(line)),
      );
      log.forEach((line) => logged.add(line));
    } catch {
      // Disco lleno o sin permiso: lo emitido ya está guardado aparte.
    }
  }

  const reportOf = (runs: readonly ScheduledRun[], bind: BindRun) =>
    reportTaskRun(runs, { ...contextOf(), bind, hasManyIssuers: allIssuers().length > 1 });

  async function report(build: () => ReturnType<typeof reportTaskRun>): Promise<void> {
    if (isReported) {
      return;
    }

    isReported = true;

    try {
      const { log, memory, notification } = build();

      // Antes de avisar: si no se puede guardar que ya se avisó, igual se avisa.
      save(memory, log);

      if (notification !== undefined) {
        await notify('ARCLI', notification);
      }
    } catch {
      // Avisar no puede cambiar lo que pasó.
    }
  }

  return {
    done: (runs, bind) => report(() => reportOf(runs, bind)),
    issued(runs, bind) {
      try {
        const { log, memory } = reportOf(runs, bind);
        const earlier = contextOf().memory;

        // Todavía no se avisó de nada: si se corta, avisa la próxima vuelta.
        save({ ...memory, avisado: earlier?.dia === memory.dia ? earlier.avisado : [] }, log);
      } catch {
        // Como en `done`.
      }
    },
    async failed(error) {
      // El sistema la cortó: el proceso termina ya, y la próxima vuelta sigue.
      if (!(error instanceof ResentSignalError)) {
        await report(() => reportFailedTaskRun(error, contextOf()));
      }
    },
  };
}
