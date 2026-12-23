import { statSync } from 'node:fs';
import { basename } from 'node:path';

import type { Clock } from '../../lib/time/clock';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { LocalDataError } from '../../modules/local-data/local-data-error';

import { type BackupKind, listBackupFiles } from './backup-files';
import { clientsDatabaseSpec } from './clients-database';
import { buildFromCopy, setAsideOrphanJournal, swapIn } from './damaged';
import {
  checkPathLength,
  databaseExists,
  type DatabaseSpec,
  ensureFolders,
  openVerifiedCopy,
  publishBuilt,
  toLocalDataError,
  withLockOf,
} from './database-file';
import { removeTemporary } from './database-temporary';
import { withSetAside } from './set-aside';
import { loadSqliteDriver, type SqliteConnection, type SqliteDriver } from './sqlite-driver';
import { receivedDatabaseSpec } from './sqlite-received-store';
import { vouchersDatabaseSpec } from './sqlite-voucher-record-store';

/**
 * Las copias de las bases locales (ARQ-12 PR 4b): listarlas y restaurar una base desde una copia, para DATOS-1.
 * comprobantes.db tiene las suyas en `datos/<CUIT>/<entorno>/copias/` y clientes.db, una por CUIT para los dos
 * entornos, en `datos/<CUIT>/copias/`. Las dos bases se listan y se restauran igual (`listBackups`, `restoreBackup`):
 * solo cambia su `DatabaseSpec`. Cómo se hacen y cuántas quedan está en backup-files.ts.
 */

export interface LocalDataBackup {
  readonly kind: BackupKind;
  /** La ruta absoluta de la copia. */
  readonly path: string;
  /** Cuándo se hizo, ISO UTC al segundo (del `Clock` de quien la hizo: va en el nombre, en hora argentina). */
  readonly createdAt: string;
  readonly sizeBytes: number;
}

/** Lo que hace falta para llegar a clientes.db de un CUIT (sin entorno: es una para los dos). */
export interface ClientBackupsOptions {
  readonly clock: Clock;
  readonly cuit: string;
  readonly dataDirectory: string;
  readonly version: string;
  /**
   * @internal Solo tests: la espera de cada sentencia si la base está tomada, por intento, en ms (por defecto 5000).
   * El driver la hace de a vueltas cortas (`BUSY_SLICE_MS`).
   */
  readonly busyTimeoutMs?: number;
}

export interface VoucherBackupsOptions extends ClientBackupsOptions {
  readonly environment: ArcliEnvironment;
}

export interface RestoredVoucherBackup {
  /** La copia desde la que se repuso la base (no se borra ni se mueve). */
  readonly restoredFrom: string;
  /** Donde quedó la base que estaba (`<base>.reemplazada-<día>-<hora>.db`); sin base, `undefined`. */
  readonly replaced?: string;
}

/**
 * Las copias de comprobantes.db de un CUIT y entorno, de la más nueva a la más vieja. Sin carpeta de copias, ninguna
 * (y no se crea nada). No abre ninguna: una copia de la lista puede estar dañada (`restoreVoucherBackup` lo dice).
 */
export function listVoucherBackups(options: VoucherBackupsOptions): Promise<readonly LocalDataBackup[]> {
  return listBackups(vouchersDatabaseSpec(options));
}

/**
 * Las copias de clientes.db de un CUIT, como `listVoucherBackups`.
 */
export function listClientBackups(options: ClientBackupsOptions): Promise<readonly LocalDataBackup[]> {
  return listBackups(clientsDatabaseSpec(options));
}

/** Las copias de recibidos.db de un CUIT y entorno, como `listVoucherBackups`. */
export function listReceivedBackups(options: VoucherBackupsOptions): Promise<readonly LocalDataBackup[]> {
  return listBackups(receivedDatabaseSpec(options));
}

function listBackups({ backups }: DatabaseSpec): Promise<readonly LocalDataBackup[]> {
  return Promise.resolve(
    listBackupFiles(backups).map(({ createdAt, kind, path, sizeBytes }) => ({ createdAt, kind, path, sizeBytes })),
  );
}

/** Si hay algo en el lugar de la base; una carpeta no es una base y no se mueve. */
function hasCurrentDatabase(file: string): boolean {
  try {
    if (!statSync(file).isFile()) {
      throw new LocalDataError('unavailable', `${file} no es un archivo.`);
    }

    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

/**
 * Repone comprobantes.db desde una copia sana de la misma base, CUIT y entorno, apartando la actual (sana o dañada)
 * como `comprobantes.reemplazada-<día>-<hora>.db` con su `-journal`, y anota el evento `base-repuesta`
 * (`restoreBackup`). Una copia dañada da `damaged`; de otra base, CUIT o entorno, `mismatch`; de un ARCLI más nuevo,
 * `newer-version`: en todos los casos sin tocar nada. Con la base abierta por otro programa (Windows), `locked`. Nada
 * se borra.
 *
 * Antes de apartar la actual se espera a que termine la escritura de otro ARCLI que esté en curso (`BEGIN EXCLUSIVE`).
 * Un ARCLI que ya la tenía abierta y escribe después no escribe en la reemplazada: SQLite da
 * SQLITE_READONLY_DBMOVED y vuelve a correr la operación sobre la restaurada (`withWriteRetry`, ARQ-37). La escritura
 * que estaba en curso sí queda en la reemplazada, y una lectura ya abierta lee esa: DATOS-1 tiene que pedir restaurar
 * sin otros ARCLI abiertos.
 */
export function restoreVoucherBackup(options: VoucherBackupsOptions, backup: string): Promise<RestoredVoucherBackup> {
  return restoreBackup(vouchersDatabaseSpec(options), options, backup);
}

/**
 * Repone clientes.db de un CUIT desde una copia sana de esa base y ese CUIT, apartando la actual como
 * `clientes.reemplazada-<día>-<hora>.db`, con las mismas reglas que `restoreVoucherBackup` (una copia dañada, de otra
 * base u otro CUIT, o de un ARCLI más nuevo no toca nada; nada se borra). clientes.db no tiene tabla de eventos: no se
 * anota nada adentro, y queda la reemplazada.
 */
export function restoreClientBackup(options: ClientBackupsOptions, backup: string): Promise<RestoredVoucherBackup> {
  return restoreBackup(clientsDatabaseSpec(options), options, backup);
}

/** Repone recibidos.db desde una de sus copias, como `restoreClientBackup`: tampoco tiene tabla de eventos. */
export function restoreReceivedBackup(options: VoucherBackupsOptions, backup: string): Promise<RestoredVoucherBackup> {
  return restoreBackup(receivedDatabaseSpec(options), options, backup);
}

/** Restaurar una base cualquiera desde una copia: lo de `restoreVoucherBackup`, con la base que dice `spec`. */
async function restoreBackup(
  spec: DatabaseSpec,
  options: Pick<ClientBackupsOptions, 'clock' | 'version'>,
  backup: string,
): Promise<RestoredVoucherBackup> {
  checkPathLength(spec.file);

  const driver = await loadSqliteDriver();
  const now = options.clock.now();
  const context = { now: now.toISOString(), version: options.version };
  /** La base nueva desde la copia, armada en un temporal y todavía sin ponerla. */
  const build = (datos: Record<string, string>) => {
    const source = openVerifiedCopy(driver, spec, backup);

    try {
      return buildFromCopy(driver, spec, context, source, { ...datos, copia: basename(backup) });
    } finally {
      source.close();
    }
  };

  // Antes de tocar nada, la copia tiene que servir.
  openVerifiedCopy(driver, spec, backup).close();
  ensureFolders(spec);

  return withLockOf(driver, spec, async () => {
    if (!hasCurrentDatabase(spec.file)) {
      const temporary = build({});

      try {
        // Un -journal que quedó sin su base se reproduciría sobre la restaurada: se aparta antes.
        await setAsideOrphanJournal(spec.file, undefined, now);
      } catch (error) {
        removeTemporary(temporary);
        throw error;
      }

      publishBuilt(spec, temporary, 'fail');

      return { restoredFrom: backup };
    }

    waitForWriters(driver, spec);

    return withSetAside(spec.file, 'reemplazada', now, 'locked', async (aside) => {
      await swapIn(spec, aside, build({ reemplazada: basename(aside) }), 'locked');

      return { replaced: aside, restoredFrom: backup };
    });
  });
}

/**
 * Espera a que termine la escritura en curso de otro ARCLI (`BEGIN EXCLUSIVE` y suelta enseguida). Una base que no se
 * puede abrir (dañada) no tiene a nadie escribiendo: se sigue. Tomada más que la espera, `locked`.
 */
function waitForWriters(driver: SqliteDriver, spec: DatabaseSpec): void {
  let connection: SqliteConnection;

  try {
    // Una que ni tiene la cabecera de SQLite no se abre: SQLite podría deshacer (y borrar) su -journal, que se aparta
    // con ella byte a byte.
    if (!databaseExists(spec.file)) {
      return;
    }

    // Sin pragmas: es una base que no se verificó, y `journal_mode = DELETE` convertiría un WAL ajeno.
    connection = driver.open(spec.file, { mustExist: true, timeoutMs: spec.busyTimeoutMs });
  } catch {
    return;
  }

  try {
    connection.exec('BEGIN EXCLUSIVE');
    connection.exec('ROLLBACK');
  } catch (error) {
    const mapped = toLocalDataError(error);

    if (mapped instanceof LocalDataError && mapped.reason === 'locked') {
      throw mapped;
    }
  } finally {
    connection.close();
  }
}
