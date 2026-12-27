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
  readonly arcli: { readonly cliPath?: string; readonly isTemporary?: boolean; readonly nodePath?: string };
  /** Las variables que necesita para usar la misma carpeta de datos. */
  readonly environment: Readonly<Record<string, string>>;
}

export interface TaskStatus {
  /** El sistema la tiene cargada. */
  readonly active: boolean;
  /** Dijeron que sí a que salgan solos. */
  readonly allowed: boolean;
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
  /** La registra, también si ya estaba: toma las opciones de esta versión. Si no se puede, `AppError` y queda la de antes. */
  activate(): Promise<ActivateOutcome>;
  /** Si ya se contestó si querían que salgan solos: no se vuelve a preguntar. */
  answered(): boolean;
  /** Si acá se puede crear. */
  canActivate(): boolean;
  /** `false` si no había ninguna. */
  deactivate(): Promise<boolean>;
  /** Contestaron que no. */
  decline(): void;
  /** Con otras rutas, la pone al día; si está igual, no toca nada. */
  refresh(): Promise<ActivateOutcome>;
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
          // Una `ARCLI_EMISOR` de toda la computadora la dejaría en un solo CUIT: vacía, vale para todos.
          environment: { ...environment, ARCLI_EMISOR: '', NO_UPDATE_NOTIFIER: '1', [TASK_VARIABLE]: '1' },
        };
  const readSaved = () => parseSaved(system.read(savedPath));
  const save = (saved: SavedTask) => system.write(savedPath, `${JSON.stringify(saved, null, 2)}\n`);
  const removeFiles = () => task.paths.forEach((path) => system.remove(path));
  // Sin el archivo no hay tarea: así, a quien no la usa, no se le corre ningún programa.
  const isActive = () => system.exists(mainPath) && task.isLoaded();
  const canActivate = () => command !== undefined && !arcli.isTemporary && task.unavailable?.(command) === undefined;

  /** Lo que había antes, si algo falló a mitad: una que andaba sigue andando, y una nueva no queda. */
  async function restore(before: ReadonlyArray<string | undefined>, wasActive: boolean): Promise<void> {
    try {
      if (before.every((content) => content === undefined)) {
        await task.unload();
      }
    } finally {
      // Una nueva, sin sus archivos, no aparece sola en el próximo inicio de sesión después de decir que no se pudo.
      task.paths.forEach((path, index) => {
        const content = before[index];

        if (content === undefined) {
          system.remove(path);
        } else {
          system.write(path, content);
        }
      });
    }

    if (wasActive) {
      await task.load();
    }
  }

  async function register(onlyIfChanged: boolean): Promise<ActivateOutcome> {
    if (!command) {
      throw new InputValidationError(
        'Este ARCLI corre desde el código fuente, y la tarea no lo puede abrir.',
        undefined,
        'Activala con el ARCLI instalado.',
      );
    }

    if (arcli.isTemporary) {
      throw new InputValidationError(
        'Este ARCLI es una copia temporal, como la de npx, pnpm dlx o bunx, y se puede borrar en cualquier momento: la tarea dejaría de andar sin avisar.',
        undefined,
        'Instalalo, por ejemplo con `npm install -g arcli`, y activala con ese.',
      );
    }

    const unavailable = task.unavailable?.(command);

    if (unavailable) {
      throw new AppError(unavailable.reason, { code: 'SCHEDULED_TASK_ERROR', suggestion: unavailable.suggestion });
    }

    const files = task.files(command);
    const wasActive = isActive();

    const before = task.paths.map((path) => system.read(path));
    const isSame = files.every(({ content }, index) => before[index] === content);

    if (onlyIfChanged && wasActive && isSame) {
      return 'unchanged';
    }

    try {
      files.forEach(({ content, path }) => system.write(path, content));
      await task.load();
      save({ permiso: true, rutas: programs });
    } catch (error) {
      try {
        await restore(before, wasActive);
      } catch {
        // Manda el error de antes.
      }

      throw taskError(wasActive ? 'actualizar' : 'crear', error);
    }

    return wasActive ? (isSame ? 'unchanged' : 'updated') : 'activated';
  }

  return {
    activate: () => register(false),
    answered: () => readSaved().permiso !== undefined,
    canActivate,
    async deactivate() {
      try {
        const wasThere = task.paths.some((path) => system.exists(path)) || (task.isRegistered ?? task.isLoaded)();

        if (wasThere) {
          await task.unload();
          removeFiles();
          task.afterRemoving?.();
        }

        save({ permiso: false, rutas: [] });

        return wasThere;
      } catch (error) {
        throw taskError('sacar', error);
      }
    },
    decline: () => save({ permiso: false, rutas: [] }),
    refresh: () => register(true),
    status() {
      const active = isActive();
      const { permiso, rutas } = readSaved();

      return {
        active,
        allowed: permiso === true,
        missing: active ? rutas.find((path) => !system.exists(path)) : undefined,
        path: mainPath,
        registeredAs: task.registeredAs,
      };
    },
  };
}
