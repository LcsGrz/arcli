import { closeSync, fstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import { basename, dirname } from 'node:path';

import { errorFields } from '../../lib/debug/debug-error';
import { debugLog, elapsedMs } from '../../lib/debug/debug-log';
import { LocalDataError, type LocalDataErrorReason } from '../../modules/local-data/local-data-error';
import { restrictFolderToOwner } from '../files/restrict-to-owner';

import { type BackupTarget, discardBackup, pruneMigrationBackups, writeBackup } from './backup-files';
import { ARCLI_APPLICATION_ID, checkHealthAndIdentity, checkVersionAndOwner } from './database-checks';
import { fileIdentity, SQLITE_MIN_SIZE, vanished, VANISHED_ATTEMPTS } from './database-identity';
import { waitForTurn, withDatabaseLock } from './database-lock';
import { createTemporaryFile, publishTemporary, removeStaleTemporaries, removeTemporary } from './database-temporary';
import {
  applyMigrations,
  inImmediateTransaction,
  latestVersion,
  migrate,
  type MigrationBackup,
  type MigrationContext,
  type SqliteMigration,
} from './migrations';
import {
  assertCopySchema,
  assertParentTables,
  assertWritableSchema,
  restoreMissingTables,
  type SchemaRepairSpec,
} from './schema-repair';
import type { SqliteConnection, SqliteDriver } from './sqlite-driver';
import { classifySqliteError } from './sqlite-errors';

/**
 * En Windows SQLite no abre rutas de 259 caracteres o más (medido en el CI del 25/11 con Node 22, 24 y 26: 250 abre y
 * escribe, con un `-journal` de 258; 259 da SQLITE_CANTOPEN). La base tiene que dejar lugar a su `-journal` (8 más):
 * 250 es lo medido. El temporal donde se arma tiene el mismo largo que la base (database-temporary.ts). Se dice
 * antes, sin crear carpetas.
 */
const WINDOWS_MAX_DATABASE_PATH = 250;

/** La cabecera de un archivo de SQLite (https://www.sqlite.org/fileformat.html#the_database_header). */
const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'latin1');

/** Lo que distingue una base de ARCLI de otra: la base y su dueño, en `metadatos`. */
export interface DatabaseSpec {
  readonly file: string;
  /** Las carpetas que se crean solo para el dueño al crear la base, de afuera hacia adentro. */
  readonly folders: readonly string[];
  /** Las claves de `metadatos` que tienen que coincidir con la ruta (`base`, `emisor_cuit`, `entorno`). */
  readonly identity: Readonly<Record<string, string>>;
  readonly migrations: readonly SqliteMigration[];
  readonly busyTimeoutMs: number;
  /** Dónde van sus copias: la de antes de migrar se hace siempre (ARQ-12 PR 4b). */
  readonly backups: BackupTarget;
  /** El archivo del turno de la base (database-lock.ts), en `datos/`. */
  readonly lock: string;
  /**
   * Pragmas de cada conexión que escribe, además de los de siempre y después de ellos (clientes.db: `secure_delete`,
   * CLIENTES-1).
   */
  readonly connectionPragmas?: readonly string[];
  /**
   * Si la base anota lo que le pasa en la tabla `eventos` (comprobantes.db: `base-repuesta` al reponerla o restaurarla).
   * clientes.db no tiene esa tabla: restaurarla no anota nada (queda la reemplazada).
   */
  readonly eventLog: boolean;
  /** Lo que hace la base después de reponer tablas que faltaban, en la misma transacción (`SchemaRepairSpec`). */
  readonly afterTablesRestored?: SchemaRepairSpec['afterTablesRestored'];
  /**
   * Dañada o perdida, se repone siempre vacía y nunca desde una copia ni una apartada (pendientes.db: una fila vieja que
   * revive puede facturar dos veces).
   */
  readonly rebuildEmpty?: boolean;
}

/** Cuál es, para `--debug`: nunca la ruta, que lleva el CUIT. */
export const debugBase = ({ identity }: Pick<DatabaseSpec, 'identity'>): string | undefined => identity.base;

const ERRNO_REASONS: Readonly<Record<string, LocalDataErrorReason>> = {
  EACCES: 'read-only',
  EDQUOT: 'disk-full',
  EISDIR: 'unavailable',
  ENAMETOOLONG: 'path-too-long',
  ENOENT: 'unavailable',
  ENOSPC: 'disk-full',
  ENOTDIR: 'unavailable',
  EPERM: 'read-only',
  EROFS: 'read-only',
};

/** Un error de SQLite o del disco, como `LocalDataError` si dice algo de la base; si no (un bug), como vino. */
export function toLocalDataError(error: unknown): unknown {
  if (error instanceof LocalDataError) {
    return error;
  }

  const kind = classifySqliteError(error);

  if (kind !== undefined && kind !== 'unique') {
    return new LocalDataError(kind, (error as Error).message, { cause: error });
  }

  const { code } = (error ?? {}) as NodeJS.ErrnoException;
  const reason = typeof code === 'string' ? ERRNO_REASONS[code] : undefined;

  return reason === undefined ? error : new LocalDataError(reason, (error as Error).message, { cause: error });
}

export function checkPathLength(file: string): void {
  if (process.platform === 'win32' && file.length > WINDOWS_MAX_DATABASE_PATH) {
    throw new LocalDataError(
      'path-too-long',
      `La ruta de la base tiene ${file.length} caracteres: en Windows SQLite no la abre (con su -journal) si pasa de ${WINDOWS_MAX_DATABASE_PATH}.`,
    );
  }
}

/**
 * Mira la cabecera sin SQLite: `false` si no está, y `LocalDataError('damaged')` si no es una base de SQLite (vacía,
 * cortada, otro formato). Una carpeta en su lugar no es daño: `unavailable`.
 */
export function databaseExists(file: string): boolean {
  let descriptor: number;

  try {
    descriptor = openSync(file, 'r');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;

    if (code === 'ENOENT') {
      return false;
    }

    // Sin permiso para leer la base no es que la carpeta sea de solo lectura: no se puede abrir.
    throw code === 'EACCES' || code === 'EPERM'
      ? new LocalDataError('unavailable', `No hay permiso para leer ${file}.`, { cause: error })
      : toLocalDataError(error);
  }

  try {
    const stats = fstatSync(descriptor);

    if (!stats.isFile()) {
      throw new LocalDataError('unavailable', `${file} no es un archivo.`);
    }

    const header = Buffer.alloc(SQLITE_HEADER.length);

    if (stats.size < SQLITE_MIN_SIZE || readSync(descriptor, header, 0, header.length, 0) < header.length) {
      throw new LocalDataError('damaged', `${file} pesa ${stats.size} bytes: no es una base de SQLite entera.`);
    }

    if (!header.equals(SQLITE_HEADER)) {
      throw new LocalDataError('damaged', `${file} no es una base de SQLite.`);
    }

    return true;
  } catch (error) {
    throw toLocalDataError(error);
  } finally {
    closeSync(descriptor);
  }
}

/** Lo de cada conexión que escribe: lo que se guardó está en el disco al volver (FULL y, en macOS, fullfsync). */
const CONNECTION_PRAGMAS = [
  'PRAGMA journal_mode = DELETE',
  'PRAGMA synchronous = FULL',
  'PRAGMA fullfsync = 1',
  'PRAGMA trusted_schema = OFF',
  'PRAGMA foreign_keys = ON',
];

/** De a una: así, con la base tomada, cada una espera de a vueltas (`SqliteConnection.exec`, ARQ-30). */
function applyConnectionPragmas(connection: SqliteConnection, spec: Pick<DatabaseSpec, 'connectionPragmas'>): void {
  [...CONNECTION_PRAGMAS, ...(spec.connectionPragmas ?? [])].forEach((pragma) => connection.exec(pragma));
}

function openConnection(driver: SqliteDriver, file: string, spec: DatabaseSpec, readOnly = false): SqliteConnection {
  try {
    // Siempre un archivo que ya está (la base, su temporal creado con `wx`, una copia): SQLite no crea ninguno.
    return driver.open(file, { mustExist: true, readOnly, timeoutMs: spec.busyTimeoutMs });
  } catch (error) {
    throw toLocalDataError(error);
  }
}

/** Una conexión que escribe, con los pragmas de siempre: para armar una base en su temporal. */
export function openWritableConnection(driver: SqliteDriver, file: string, spec: DatabaseSpec): SqliteConnection {
  const connection = openConnection(driver, file, spec);

  try {
    applyConnectionPragmas(connection, spec);

    return connection;
  } catch (error) {
    connection.close();
    throw toLocalDataError(error);
  }
}

/**
 * La copia de antes de migrar, con el nombre que va a `migraciones.copia`. Se hace siempre (no depende de las copias
 * diarias). Si falla, no se migra: `unavailable`, salvo la base tomada por otro (`locked`), que se reintenta.
 */
function backupBeforeMigration(connection: SqliteConnection, spec: DatabaseSpec, context: MigrationContext): string {
  try {
    return basename(
      writeBackup(connection, spec.backups, new Date(context.now), 'migration', latestVersion(spec.migrations)),
    );
  } catch (error) {
    const mapped = toLocalDataError(error);

    if (mapped instanceof LocalDataError && mapped.reason === 'locked') {
      throw mapped;
    }

    throw new LocalDataError(
      'unavailable',
      `No se pudo copiar ${spec.file} antes de migrarla (${String((error as Error | undefined)?.message)}): no se migra.`,
      { cause: error },
    );
  }
}

/**
 * La copia de antes de migrar para `migrate`: hacerla, descartarla si no sirvió (otro migró en el medio, o la migración
 * falló y se deshizo sin anotarla) y la retención.
 */
function migrationBackup(connection: SqliteConnection, spec: DatabaseSpec, context: MigrationContext): MigrationBackup {
  return {
    discard: (copy) => discardBackup(spec.backups, copy),
    settle() {
      try {
        const referenced = connection
          .all('SELECT copia FROM migraciones WHERE copia IS NOT NULL')
          .map(({ copia }) => String(copia));

        pruneMigrationBackups(spec.backups, new Set(referenced), new Date(context.now));
      } catch {
        // La retención nunca hace fallar la operación: queda una copia de más hasta la próxima migración.
      }
    },
    take: () => backupBeforeMigration(connection, spec, context),
  };
}

/** Cómo se abre una base que existe. */
export interface OpenVerifiedOptions {
  /**
   * Para escribir: crea vacías las tablas que faltan, o da `damaged` si falta una de la que dependen otras o una
   * columna; en una menor más nueva, una tabla o columna que falta es `newer-version` (schema-repair.ts). Leer no
   * cambia la base: una tabla o columna que falta es `damaged` en la consulta (ARQ-38).
   */
  readonly restoreMissingTables?: boolean;
  /** Con `restoreMissingTables`, las tablas que se crearon, si se creó alguna: para avisar. */
  readonly onTablesRestored?: (tables: readonly string[]) => void;
}

/**
 * Abre una base que existe, en orden: cabecera (lo hizo `databaseExists`), versión y dueño sin escribir nada, pragmas,
 * `quick_check`, `metadatos`, si hace falta, la copia de antes de migrar y la migración y, para escribir, las tablas que
 * faltan. La conexión es normal y no `readOnly`: tras un corte queda un `-journal` caliente que solo una conexión que
 * escribe puede deshacer (SQLITE_READONLY_ROLLBACK).
 */
export function openVerified(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
  options: OpenVerifiedOptions = {},
): SqliteConnection {
  const start = performance.now();
  const connection = openConnection(driver, spec.file, spec);

  try {
    checkVersionAndOwner(connection, spec);
    applyConnectionPragmas(connection, spec);
    checkHealthAndIdentity(connection, spec);
    assertParentTables(driver, connection, spec);
    migrate(connection, spec.migrations, context, {
      ...migrationBackup(connection, spec, context),
      migrated: (desde, hasta) => debugLog('datos', { base: debugBase(spec), accion: 'migrada', desde, hasta }),
    });

    if (options.restoreMissingTables) {
      assertWritableSchema(driver, connection, spec);
    }

    const restored = options.restoreMissingTables ? restoreMissingTables(driver, connection, spec, context) : [];

    if (restored.length > 0) {
      debugLog('datos', { base: debugBase(spec), accion: 'tablas-repuestas' });
      options.onTablesRestored?.(restored);
    }

    debugLog('datos', { base: debugBase(spec), accion: 'abierta', ms: elapsedMs(start) });

    return connection;
  } catch (error) {
    connection.close();

    const mapped = toLocalDataError(error);

    debugLog('datos', { base: debugBase(spec), accion: 'no-abre', ...errorFields(mapped) });
    throw mapped;
  }
}

/**
 * Una copia, para reponer o restaurar desde ella: se abre `readOnly` (no se toca nada del archivo, ni un `-journal`) y
 * tiene que ser una base entera y sana de la misma base, CUIT y entorno, con las tablas y columnas de su versión
 * (`assertCopySchema`): si no, `damaged`, `mismatch` o `newer-version`. Una que no está es `unavailable`.
 */
export function openVerifiedCopy(driver: SqliteDriver, spec: DatabaseSpec, copy: string): SqliteConnection {
  if (!databaseExists(copy)) {
    throw new LocalDataError('unavailable', `La copia ${copy} no está.`);
  }

  const connection = openConnection(driver, copy, spec, true);

  try {
    checkVersionAndOwner(connection, { file: copy, migrations: spec.migrations });
    checkHealthAndIdentity(connection, { file: copy, identity: spec.identity, migrations: spec.migrations });
    assertCopySchema(driver, connection, { file: copy, migrations: spec.migrations });

    return connection;
  } catch (error) {
    connection.close();
    throw toLocalDataError(error);
  }
}

/** Corre `work` con el turno de la base (database-lock.ts); un error al pedirlo, como `LocalDataError` si dice algo. */
export async function withLockOf<T>(driver: SqliteDriver, spec: DatabaseSpec, work: () => Promise<T> | T): Promise<T> {
  try {
    return await withDatabaseLock(driver, spec.lock, work);
  } catch (error) {
    throw toLocalDataError(error);
  }
}

/**
 * Espera a que nadie tenga el turno de la base, sin crear su archivo; `false` si no está (`waitForTurn`). También
 * `false`, sin esperar, si no se puede pedir por solo lectura (con `datos/` de solo lectura y el archivo del turno
 * escribible, SQLite lo abre para escribir y `BEGIN EXCLUSIVE` no puede crear su `-journal`: SQLITE_READONLY_DIRECTORY,
 * 1544; con el archivo en 0400 lo abre de solo lectura y el turno se toma igual): ahí nadie de este usuario puede estar apartando ni reponiendo la
 * base, y leer no tiene que fallar por no poder pedir un turno (ARQ-37).
 */
async function waitForTurnOf(driver: SqliteDriver, spec: DatabaseSpec): Promise<boolean> {
  try {
    return await waitForTurn(driver, spec.lock);
  } catch (error) {
    const mapped = toLocalDataError(error);

    if (mapped instanceof LocalDataError && mapped.reason === 'read-only') {
      return false;
    }

    throw mapped;
  }
}

/** Las carpetas de la base, solo para el dueño. */
export function ensureFolders(spec: DatabaseSpec): void {
  try {
    mkdirSync(dirname(spec.file), { mode: 0o700, recursive: true });
    spec.folders.forEach(restrictFolderToOwner);
  } catch (error) {
    throw toLocalDataError(error);
  }
}

/**
 * Un temporal nuevo en la carpeta de la base (vacío y solo para el dueño) que `build` llena: la base que va a ir en su
 * lugar, todavía sin ponerla. Si `build` falla, el temporal se borra. Las carpetas ya tienen que estar.
 */
export function buildTemporary(
  spec: DatabaseSpec,
  context: MigrationContext,
  build: (temporary: string) => void,
): string {
  try {
    removeStaleTemporaries(spec.file, Date.parse(context.now));

    const temporary = createTemporaryFile(spec.file);

    try {
      build(temporary);

      return temporary;
    } catch (error) {
      removeTemporary(temporary);
      throw error;
    }
  } catch (error) {
    throw toLocalDataError(error);
  }
}

/** Pone el temporal armado en el lugar de la base sin pisar otra (`publishTemporary`) y lo borra. */
export function publishBuilt(spec: DatabaseSpec, temporary: string, ifTaken: 'fail' | 'keep' = 'keep'): void {
  try {
    publishTemporary(temporary, spec.file, ifTaken);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new LocalDataError(
        'unavailable',
        `Apareció otro archivo en el lugar de ${spec.file} al reponerla: no se pisa.`,
        {
          cause: error,
        },
      );
    }

    throw toLocalDataError(error);
  } finally {
    removeTemporary(temporary);
  }
}

/**
 * Llena `temporary` con la base entera vacía: esquema, `application_id` y `metadatos` en una transacción, más lo que
 * sume `extra` en la misma.
 */
export function buildEmptyDatabase(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
  temporary: string,
  extra?: (connection: SqliteConnection) => void,
): void {
  const creationMetadata = { creada_el: context.now, creada_por_version: context.version };
  const connection = openWritableConnection(driver, temporary, spec);

  try {
    inImmediateTransaction(connection, () => {
      applyMigrations(connection, spec.migrations, 0, context);
      connection.exec(`PRAGMA application_id = ${ARCLI_APPLICATION_ID}`);

      for (const [clave, valor] of Object.entries({ ...spec.identity, ...creationMetadata })) {
        connection.run('INSERT INTO metadatos (clave, valor) VALUES (:clave, :valor)', { clave, valor });
      }

      extra?.(connection);
    });
  } finally {
    connection.close();
  }
}

/**
 * Crea la base entera en un temporal y recién ahí la pone en su lugar: nadie ve una base a medias. Las carpetas ya
 * tienen que estar (`ensureFolders`).
 */
export function createDatabase(driver: SqliteDriver, spec: DatabaseSpec, context: MigrationContext): void {
  publishBuilt(
    spec,
    buildTemporary(spec, context, (temporary) => buildEmptyDatabase(driver, spec, context, temporary)),
  );
  debugLog('datos', { base: debugBase(spec), accion: 'creada' });
}

/**
 * Para leer: la base abierta y verificada, o `undefined` si no está (y no se crea nada). Sin base y con el archivo del
 * turno, puede ser que otro la esté cambiando (apartó una dañada o restauró una copia, con el turno) y todavía no puso
 * la nueva: se espera su turno y se vuelve a mirar una vez (ARQ-34). Sin esperar, un CAE guardado daría "no está". Si
 * el turno no se suelta en su espera, `locked`, nunca `undefined`. Sin archivo del turno nadie lo pidió nunca: no se
 * espera ni se crea. Si el turno no se puede pedir por solo lectura (`datos/` de solo lectura, ARQ-37), `undefined`
 * sin esperar (`waitForTurnOf`). Para escribir en una que tiene que existir, con `restoreMissingTables`.
 */
export async function openExistingDatabase(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
  options: OpenVerifiedOptions = {},
): Promise<SqliteConnection | undefined> {
  checkPathLength(spec.file);

  let waited = false;

  for (let attempt = 1; ; attempt += 1) {
    const before = fileIdentity(spec.file);

    if (!databaseExists(spec.file)) {
      if (waited || !(await waitForTurnOf(driver, spec))) {
        return undefined;
      }

      waited = true;
      continue;
    }

    try {
      return openVerified(driver, spec, context, options);
    } catch (error) {
      if (attempt >= VANISHED_ATTEMPTS || !vanished(error, spec.file, before)) {
        throw error;
      }
    }
  }
}

/**
 * Para escribir: la abre o, si no está, la crea en la última versión, con `metadatos` y carpetas solo del dueño. Crear
 * es con el turno de la base: si otro la está creando o reponiendo, se espera y vale la suya. Con el turno y sin base,
 * `whenMissing` decide qué poner: una vacía con `createFreshDatabase` (damaged.ts), que antes aparta un `-journal`
 * huérfano, o en `save` la repuesta desde las copias si las hay. No tiene default: crear sin apartar ese journal
 * dejaba la base nueva rota. Como es para escribir, crea vacías las tablas que faltan (schema-repair.ts).
 */
export async function openOrCreateDatabase(
  driver: SqliteDriver,
  spec: DatabaseSpec,
  context: MigrationContext,
  whenMissing: () => Promise<void> | void,
  onTablesRestored?: OpenVerifiedOptions['onTablesRestored'],
): Promise<SqliteConnection> {
  checkPathLength(spec.file);

  for (let attempt = 1; ; attempt += 1) {
    if (!databaseExists(spec.file)) {
      ensureFolders(spec);
      await withLockOf(driver, spec, async () => {
        if (!databaseExists(spec.file)) {
          // De nuevo: mientras esperaba el turno, otro ARCLI pudo eliminar ese CUIT con sus carpetas.
          ensureFolders(spec);
          await whenMissing();
        }
      });
    }

    const before = fileIdentity(spec.file);

    try {
      return openVerified(driver, spec, context, { onTablesRestored, restoreMissingTables: true });
    } catch (error) {
      if (attempt >= VANISHED_ATTEMPTS || !vanished(error, spec.file, before)) {
        throw error;
      }
    }
  }
}
