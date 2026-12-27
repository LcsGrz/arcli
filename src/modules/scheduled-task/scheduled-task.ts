import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { errorText } from '../../lib/files/file-error';
import { fieldsOf } from '../../lib/objects/fields-of';

import { linuxTask } from './linux-task';
import { macTask } from './mac-task';
import type { PlatformTask, TaskCommand, TaskOwner } from './platform-task';
import { windowsTask } from './windows-task';

/*
 * La tarea del sistema que emite los programados: una por usuario y carpeta de datos, no una por comprobante. Cada hora
 * corre `arcli programadas correr`, el mismo comando que corre la persona: no hay otro camino de emisión. Se crea solo
 * con su permiso.
 */

/** Con esto `correr` sabe que lo corre la tarea, y avisa con una notificación. */
export const TASK_VARIABLE = 'ARCLI_TAREA';

export interface ScheduledTaskOptions extends TaskOwner {
  /** Las rutas de este ARCLI; sin `cliPath` corre desde el código fuente. */
  readonly arcli: { readonly cliPath?: string; readonly nodePath?: string };
  /** Las variables que necesita para usar la misma carpeta de datos. */
  readonly environment: Readonly<Record<string, string>>;
}

export interface TaskStatus {
  /** El sistema la tiene cargada. */
  readonly active: boolean;
  /** Un programa que la tarea abre y ya no está: no va a emitir nada. */
  readonly missing?: string;
  /** Donde está, o quedaría, el archivo de la tarea. */
  readonly path: string;
  /** Dónde más queda (`PlatformTask.registeredAs`). */
  readonly registeredAs?: string;
}

/** Si los programados salen solos. */
export const runsAlone = ({ active, missing }: TaskStatus): boolean => active && missing === undefined;

export type ActivateOutcome = 'activated' | 'unchanged' | 'updated';

export interface ScheduledTask {
  /** La crea, o la actualiza si las rutas cambiaron. Tira `AppError` si no se pudo. */
  activate(): Promise<ActivateOutcome>;
  /** Si ya se contestó si querían que salgan solos: no se vuelve a preguntar. */
  answered(): boolean;
  /** Si acá se puede crear. */
  canActivate(): boolean;
  /** `false` si no había ninguna. */
  deactivate(): Promise<boolean>;
  /** Contestaron que no. */
  decline(): void;
  status(): TaskStatus;
}

/** Lo que se guarda de la tarea: lo que contestó la persona y las rutas que abre. */
interface SavedTask {
  readonly permiso?: boolean;
  readonly rutas: readonly string[];
}

function parseSaved(content: string | undefined): SavedTask {
  try {
    const { permiso, rutas } = fieldsOf(JSON.parse(content ?? '{}'));

    return {
      permiso: typeof permiso === 'boolean' ? permiso : undefined,
      rutas: Array.isArray(rutas) ? rutas.filter((path) => typeof path === 'string') : [],
    };
  } catch {
    return { rutas: [] };
  }
}

function platformTask(owner: TaskOwner): PlatformTask {
  if (owner.system.platform === 'darwin') {
    return macTask(owner);
  }

  // En lo demás, systemd; donde no está, explica que no se puede.
  return owner.system.platform === 'win32' ? windowsTask(owner) : linuxTask(owner);
}

const taskError = (what: string, cause: unknown) =>
  new AppError(`No se pudo ${what} la tarea que emite los programados: ${errorText(cause).replace(/\.$/, '')}.`, {
    cause,
    code: 'SCHEDULED_TASK_ERROR',
    suggestion: 'Los programados siguen guardados: ese día los emitís con `arcli programadas correr`.',
  });

export function openScheduledTask(options: ScheduledTaskOptions): ScheduledTask {
  const { arcli, environment, folder, system } = options;
  const task = platformTask(options);
  const [mainPath] = task.paths;
  const savedPath = system.platform === 'win32' ? `${folder}\\tarea.json` : `${folder}/tarea.json`;
  const programs =
    arcli.cliPath === undefined ? [] : [arcli.nodePath, arcli.cliPath].filter((path) => path !== undefined);
  const command: TaskCommand | undefined =
    programs.length === 0
      ? undefined
      : {
          command: [...programs, 'programadas', 'correr'],
          // Sin nada para hoy no se conecta a nada, tampoco para ver si hay una versión nueva.
          environment: { ...environment, NO_UPDATE_NOTIFIER: '1', [TASK_VARIABLE]: '1' },
        };
  const readSaved = () => parseSaved(system.read(savedPath));
  const save = (saved: SavedTask) => system.write(savedPath, `${JSON.stringify(saved, null, 2)}\n`);
  const removeFiles = () => task.paths.forEach((path) => system.remove(path));
  // Sin el archivo no hay tarea: así, a quien no la usa, no se le corre ningún programa.
  const isActive = () => system.exists(mainPath) && task.isLoaded();

  return {
    async activate() {
      if (!command) {
        throw new InputValidationError(
          'Este ARCLI corre desde el código fuente, y la tarea no lo puede abrir.',
          undefined,
          'Activala con el ARCLI instalado.',
        );
      }

      const unavailable = task.unavailable?.(command);

      if (unavailable) {
        throw new AppError(unavailable.reason, { code: 'SCHEDULED_TASK_ERROR', suggestion: unavailable.suggestion });
      }

      const files = task.files(command);
      const wasActive = isActive();

      if (wasActive && files.every(({ content, path }) => system.read(path) === content)) {
        save({ permiso: true, rutas: programs });

        return 'unchanged';
      }

      try {
        files.forEach(({ content, path }) => system.write(path, content));
        await task.load();
      } catch (error) {
        // Sin sus archivos no puede aparecer sola la próxima vez que se inicie sesión, después de decir que no se pudo.
        try {
          removeFiles();
        } catch {
          // Manda el error de antes.
        }

        throw taskError(wasActive ? 'actualizar' : 'crear', error);
      }

      save({ permiso: true, rutas: programs });

      return wasActive ? 'updated' : 'activated';
    },
    answered: () => readSaved().permiso !== undefined,
    canActivate: () => command !== undefined && task.unavailable?.(command) === undefined,
    async deactivate() {
      try {
        const wasThere = task.paths.some((path) => system.exists(path)) || task.isLoaded();

        if (wasThere) {
          await task.unload();
          removeFiles();
        }

        save({ permiso: false, rutas: [] });

        return wasThere;
      } catch (error) {
        throw taskError('sacar', error);
      }
    },
    decline: () => save({ permiso: false, rutas: [] }),
    status() {
      const active = isActive();

      return {
        active,
        missing: active ? readSaved().rutas.find((path) => !system.exists(path)) : undefined,
        path: mainPath,
        registeredAs: task.registeredAs,
      };
    },
  };
}
