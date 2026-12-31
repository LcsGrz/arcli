import { basename } from 'node:path';

import type { ArcliEnvironment } from '../config/config.schemas';

import { localBackupNotFoundError, toLocalDataAppError } from './local-data-app-errors';
import { LocalDataError } from './local-data-error';
import type { LocalDataBackupView, LocalDatabaseRef, LocalDataPort } from './local-data-status';

/*
 * DATOS-1: `arcli datos restaurar <copia|ultima>` y Restaurar una copia del asistente. En dos pasos, para que la
 * confirmación quede en la app: `planLocalRestore` elige la copia y cuenta lo que se guardó después (sin tocar nada),
 * y `runLocalRestore` restaura. Restaurar es solo por nombre de copia (decidido el 1/12): una ruta o un nombre que no
 * está en la lista de esa base es `no-existe`.
 */

/** El argumento que elige la copia más nueva de la base. */
const LATEST_BACKUP = 'ultima';

/** El prefijo de las copias de clientes.db (`clientes-2026-11-26-120000.db`): con ese nombre, la base es clientes. */
const CLIENTS_BACKUP_PREFIX = 'clientes-';
/** Lo mismo con recibidos.db. */
const RECEIVED_BACKUP_PREFIX = 'recibidos-';

export interface LocalRestoreRequest {
  /** El nombre de una copia (`comprobantes-….db`, `clientes-….db`) o `ultima`. */
  readonly backup: string;
  /** `--clientes`: la base es clientes.db (con `ultima`, la más nueva de clientes). */
  readonly clients: boolean;
  /** El de la sesión, `--testing` o `--produccion`: el de comprobantes y recibidos (clientes es uno para los dos). */
  readonly environment: ArcliEnvironment;
  /** `--recibidos`: la base es recibidos.db. */
  readonly received?: boolean;
}

/**
 * La base que se restaura: la del flag (`--clientes` o `--recibidos`), que le gana al nombre; sin flag, la del nombre
 * de la copia (`clientes-….db`, `recibidos-….db`); si no, comprobantes del entorno. `ultima` sola es de comprobantes.
 *
 * @internal Exportada para sus tests; la usa `planLocalRestore`.
 */
export function resolveRestoreDatabase(request: LocalRestoreRequest): LocalDatabaseRef {
  const { backup, clients, environment, received } = request;

  if (clients || (!received && backup.startsWith(CLIENTS_BACKUP_PREFIX))) {
    return { base: 'clientes' };
  }

  return { base: received || backup.startsWith(RECEIVED_BACKUP_PREFIX) ? 'recibidos' : 'comprobantes', environment };
}

/** Lo que se muestra antes de confirmar: qué copia, de qué base, y qué queda solo en la apartada. */
export interface LocalRestorePlan {
  readonly database: LocalDatabaseRef;
  readonly backup: LocalDataBackupView;
  /** Si hay base ahora: si no, no se aparta nada. */
  readonly currentExists: boolean;
  /**
   * Los comprobantes guardados (o los clientes e ítems creados, cambiados o eliminados) después de la copia: quedan solo en la
   * apartada. Sin base, 0. Si la actual no se puede leer (dañada, de otra base o de un ARCLI más nuevo), no se sabe:
   * `undefined` (restaurar igual la aparta).
   */
  readonly savedAfter?: number;
}

/** El motivo por el que la base actual no se puede contar, pero sí apartar al restaurar. */
const UNREADABLE_CURRENT = new Set<string>(['damaged', 'mismatch', 'newer-version']);

/**
 * Elige la copia (por nombre exacto en la lista de esa base, o la más nueva con `ultima`) y cuenta lo que se guardó
 * después. No restaura nada, pero contar abre la base como cualquier lectura: si es de un ARCLI más viejo la migra (con
 * su copia de antes de migrar). Por eso la copia se elige antes de contar: una de migración recién hecha no pasa a ser
 * la `ultima`. La que no está: `LOCAL_DATA_ERROR` `no-existe`; la base tomada: `LOCAL_DATA_ERROR` `base-tomada`.
 */
export async function planLocalRestore(port: LocalDataPort, request: LocalRestoreRequest): Promise<LocalRestorePlan> {
  const database = resolveRestoreDatabase(request);
  const backups = await port.listBackups(database).catch((error: unknown) => {
    throw toLocalDataAppError(error, 'read', database);
  });
  const backup =
    request.backup === LATEST_BACKUP ? backups[0] : backups.find(({ path }) => basename(path) === request.backup);

  if (backup === undefined) {
    throw localBackupNotFoundError(request.backup, database);
  }

  try {
    const current = await port.describe(database, backup.createdAt);

    if (current.problem === undefined) {
      return { backup, currentExists: current.exists, database, savedAfter: current.savedSince ?? 0 };
    }

    if (!UNREADABLE_CURRENT.has(current.problem)) {
      // Tomada, sin permiso, sin lugar: restaurar tampoco podría.
      throw new LocalDataError(current.problem, 'No se pudo leer la base actual.');
    }

    return { backup, currentExists: current.exists, database };
  } catch (error) {
    if (error instanceof LocalDataError && UNREADABLE_CURRENT.has(error.reason)) {
      return { backup, currentExists: true, database };
    }

    throw toLocalDataAppError(error, 'read', database);
  }
}

export interface LocalRestoreResult {
  readonly database: LocalDatabaseRef;
  /** La copia desde la que se restauró (no se mueve ni se borra). */
  readonly restoredFrom: string;
  /** Donde quedó la base que estaba (`<base>.reemplazada-<día>-<hora>.db`); sin base, no hay. */
  readonly replaced?: string;
  /** El de `planLocalRestore`. */
  readonly savedAfter?: number;
}

/**
 * Restaura la copia del plan, ya confirmado. Una copia dañada, de otra base o de un ARCLI más nuevo no toca nada
 * (`LOCAL_DATA_ERROR` con su motivo); la actual queda apartada, nunca se borra.
 */
export async function runLocalRestore(port: LocalDataPort, plan: LocalRestorePlan): Promise<LocalRestoreResult> {
  try {
    const restored = await port.restore(plan.database, plan.backup.path);

    return {
      database: plan.database,
      restoredFrom: restored.restoredFrom,
      ...(restored.replaced === undefined ? {} : { replaced: restored.replaced }),
      ...(plan.savedAfter === undefined ? {} : { savedAfter: plan.savedAfter }),
    };
  } catch (error) {
    throw toLocalDataAppError(error, 'restore', plan.database);
  }
}
