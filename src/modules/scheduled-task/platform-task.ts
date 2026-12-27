import { ARCA_EMISSION_TIMEOUT_MS } from '../../lib/time/times';

import type { TaskSystem } from './task-system';

/** Lo que corre la tarea, siempre lo mismo: `arcli programadas correr`, con las rutas de este ARCLI. */
export interface TaskCommand {
  /** El programa y sus argumentos, con rutas absolutas. */
  readonly command: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
}

interface TaskFile {
  readonly content: string;
  readonly path: string;
}

/** Cómo se deja la tarea en un sistema operativo. */
export interface PlatformTask {
  /** Lo que se escribe. El primero es el que se muestra. */
  files(command: TaskCommand): readonly [TaskFile, ...TaskFile[]];
  /** Si el sistema la tiene y la va a correr. */
  isLoaded(): boolean;
  /** Si el sistema la tiene, aunque la hayan deshabilitado. Sin esto, `isLoaded`. */
  readonly isRegistered?: () => boolean;
  /** La carga, con los archivos ya escritos, o la carga de nuevo si estaba. Tira `TaskSystemError` si no se pudo. */
  load(): Promise<void> | void;
  /** Las rutas de `files`. */
  readonly paths: readonly [string, ...string[]];
  /** Dónde queda además del archivo, si el sistema la guarda aparte: se dice antes de pedir permiso. */
  readonly registeredAs?: string;
  /** Después de borrar los archivos. */
  readonly afterRemoving?: () => void;
  /** La saca del sistema, antes de borrar los archivos. Si no estaba, nada; si sigue ahí, tira `TaskSystemError`. */
  unload(): Promise<void> | void;
  /** Por qué acá no se puede, y qué hacer. */
  readonly unavailable?: (
    command: TaskCommand | undefined,
  ) => { readonly reason: string; readonly suggestion: string } | undefined;
}

/** De quién es la tarea. `suffix` distingue la de otra carpeta de datos (`ARCLI_CONFIG_DIR`): cada una tiene la suya. */
export interface TaskOwner {
  /** Dónde guarda ARCLI lo de la tarea. */
  readonly folder: string;
  readonly suffix: string;
  readonly system: TaskSystem;
}

/** Un programa del sistema que no hizo lo que se le pidió. */
export class TaskSystemError extends Error {
  public constructor(program: string, { status, stderr }: { readonly status: number | null; readonly stderr: string }) {
    const detail = stderr.trim().split('\n')[0];

    super(
      status === null
        ? `no se pudo correr ${program}`
        : `${program} contestó ${detail ? `"${detail}"` : `con el código ${status}`}`,
    );
    this.name = 'TaskSystemError';
  }
}

/** Al apagar o cerrar la sesión, lo que se espera a que termine: lo que puede tardar ARCA en contestar una emisión. */
export const TASK_STOP_SECONDS = ARCA_EMISSION_TIMEOUT_MS / 1000;

/** El minuto de cada hora en que corre. */
export const TASK_MINUTE = 10;
