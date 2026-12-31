import { closeSync, existsSync, fchmodSync, openSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';

import { LOCK_WAIT_MS, RESPONSIVE_BUSY_TIMEOUT_MS } from '../../lib/time/times';
import { LocalDataError } from '../../modules/local-data/local-data-error';

import { loadSqliteDriverSync, type SqliteConnection, type SqliteDriver } from './sqlite-driver';
import { classifySqliteError, isSqliteJournalTaken } from './sqlite-errors';

/**
 * El turno para cambiar qué archivo es la base (ARQ-12 PR 4b, decidido en la revisión de #318): crearla, apartar una
 * dañada y reponerla, restaurar una copia. Es una base de SQLite aparte, vacía, en la carpeta `datos/`
 * (`.turno-<CUIT>-<entorno>-comprobantes.db`, 0600), y tener el turno es tener una conexión a ella con `BEGIN EXCLUSIVE`. El bloqueo es el del sistema (fcntl en
 * POSIX, LockFileEx en Windows): lo tiene uno solo y se suelta solo si el proceso muere, así que no hay marca, turno
 * viejo, robo ni refresco. Guardar y leer no lo piden: eso lo ordena SQLite sobre la base misma. La excepción es no
 * encontrar la base: guardar la crea o la repone con el turno, y leer espera a que se suelte (`waitForTurn`, ARQ-34) y
 * vuelve a mirar, por si otro la estaba apartando o restaurando.
 *
 * Está en `datos/` y no al lado de la base porque no se borra nunca (borrarlo mientras otro espera dejaría a dos con
 * turno), y así la carpeta de la base solo tiene la base; además la ruta es más corta que la de la base, para el
 * límite de Windows.
 */

/** Cada cuánto se vuelve a pedir el turno. Cada intento espera `RESPONSIVE_BUSY_TIMEOUT_MS`, para no bloquear el proceso. */
const LOCK_POLL_MS = 50;

/** El archivo del turno, solo para el dueño. Si ya está, se usa (vacío o no, es solo para tomar el bloqueo). */
function ensureLockFile(lock: string): void {
  let descriptor: number;

  try {
    descriptor = openSync(lock, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return;
    }

    throw error;
  }

  try {
    if (process.platform !== 'win32') {
      fchmodSync(descriptor, 0o600);
    }
  } finally {
    closeSync(descriptor);
  }
}

/** `BEGIN EXCLUSIVE`; `false` si lo tiene otro (otro ARCLI o, en Windows, otro programa con su `-journal`). */
function tryTake(connection: SqliteConnection, lock: string): boolean {
  try {
    connection.exec('BEGIN EXCLUSIVE');

    return true;
  } catch (error) {
    const kind = classifySqliteError(error);

    // En Windows, OneDrive o un antivirus con el `-journal` del turno abierto: se espera como si lo tuviera otro ARCLI.
    if (kind === 'locked' || (process.platform === 'win32' && isSqliteJournalTaken(error))) {
      return false;
    }

    // Un turno dañado no es la base dañada: que nunca lleve a apartarla. No se arregla solo (decidido el 13/12: casi
    // no pasa); con ARCLI cerrado, el archivo del turno se puede borrar.
    if (kind === 'damaged') {
      throw new LocalDataError('unavailable', `El turno ${lock} no es una base de SQLite sana.`, { cause: error });
    }

    throw error;
  }
}

/**
 * Corre `work` con el turno de la base. Si lo tiene otro, espera (de a poco, sin bloquear el proceso más de 50 ms
 * seguidos) hasta que lo suelte o muera. Si no llega en 40 s, `LocalDataError('locked')`: a un proceso vivo no se le
 * saca, aunque esté pausado (Ctrl+Z) y no lo suelte nunca. Otro error al pedirlo (carpeta de solo lectura) sale como
 * vino: lo clasifica quien llama.
 */
export async function withDatabaseLock<T>(driver: SqliteDriver, lock: string, work: () => Promise<T> | T): Promise<T> {
  ensureLockFile(lock);

  const connection = driver.open(lock, { mustExist: true, timeoutMs: RESPONSIVE_BUSY_TIMEOUT_MS });

  try {
    // `performance.now`, que no retrocede: con `Date.now`, atrasar la hora del sistema estiraba la espera (ARQ-35).
    for (const deadline = performance.now() + LOCK_WAIT_MS; !tryTake(connection, lock); await pause(LOCK_POLL_MS)) {
      if (performance.now() > deadline) {
        throw new LocalDataError(
          'locked',
          `Otro proceso tiene el turno ${lock} (otro ARCLI creando o reponiendo la base, o en Windows otro programa con su -journal).`,
        );
      }
    }

    try {
      return await work();
    } finally {
      try {
        connection.exec('ROLLBACK');
      } catch {
        // Al cerrar se suelta igual.
      }
    }
  } finally {
    connection.close();
  }
}

/**
 * Espera a que nadie tenga el turno (lo toma y lo suelta enseguida), para leer, y devuelve `true`. Sin el archivo del
 * turno nadie lo pidió nunca: `false`, sin esperar ni crearlo (leer no crea nada). Mismos errores que
 * `withDatabaseLock` (tras 40 s, `locked`).
 */
export async function waitForTurn(driver: SqliteDriver, lock: string): Promise<boolean> {
  if (!existsSync(lock)) {
    return false;
  }

  await withDatabaseLock(driver, lock, () => undefined);

  return true;
}

/**
 * El mismo turno para un archivo que no es una base y se relee y escribe de forma síncrona (config.json): bloquea el
 * proceso hasta tenerlo y devuelve cómo soltarlo. Con `waitMs` en 0 prueba una sola vez. Si lo sigue teniendo otro,
 * `LocalDataError('locked')`; otro error (carpeta de solo lectura, SQLite que no carga) sale como vino.
 */
export function takeFileTurn(lock: string, waitMs: number): () => void {
  const driver = loadSqliteDriverSync();

  ensureLockFile(lock);

  const connection = driver.open(lock, {
    mustExist: true,
    timeoutMs: Math.min(waitMs, RESPONSIVE_BUSY_TIMEOUT_MS),
  });

  try {
    for (const deadline = performance.now() + waitMs; !tryTake(connection, lock);) {
      if (performance.now() >= deadline) {
        throw new LocalDataError('locked', `Otro proceso tiene el turno ${lock}.`);
      }
    }
  } catch (error) {
    connection.close();

    throw error;
  }

  // Cerrar deshace la transacción y suelta el turno.
  return () => connection.close();
}
