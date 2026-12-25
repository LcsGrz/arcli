import type { LocalDataErrorReason } from '../../modules/local-data/local-data-error';

/** Lo que dice un error de SQLite, por su código base (`errcode & 0xff`): una razón de `LocalDataError` o unicidad. */
export type SqliteErrorKind =
  Extract<LocalDataErrorReason, 'damaged' | 'disk-full' | 'locked' | 'read-only' | 'unavailable'> | 'unique';

/** Los códigos base de SQLite (https://www.sqlite.org/rescode.html) que no son errores de programación. */
const KIND_BY_PRIMARY_CODE: ReadonlyMap<number, SqliteErrorKind> = new Map([
  [5, 'locked'], // SQLITE_BUSY (261 BUSY_RECOVERY, 517 BUSY_SNAPSHOT)
  [6, 'locked'], // SQLITE_LOCKED (262 LOCKED_SHAREDCACHE)
  [8, 'read-only'], // SQLITE_READONLY (1032 READONLY_DBMOVED, 1544 READONLY_DIRECTORY)
  // SQLITE_IOERR, con todos sus extendidos (778 IOERR_WRITE, 1034 IOERR_FSYNC...): el disco o la red fallaron. No es
  // `disk-full` ni con los de escritura: sin lugar, SQLite da SQLITE_FULL (13), y un IOERR_WRITE también es un disco
  // que se desconectó o una carpeta de red que se cayó.
  [10, 'unavailable'],
  [11, 'damaged'], // SQLITE_CORRUPT
  [13, 'disk-full'], // SQLITE_FULL
  [14, 'unavailable'], // SQLITE_CANTOPEN (526 CANTOPEN_CONVPATH)
  [19, 'unique'], // SQLITE_CONSTRAINT (2067 CONSTRAINT_UNIQUE, 1555 CONSTRAINT_PRIMARYKEY)
  [26, 'damaged'], // SQLITE_NOTADB
]);

/** El código extendido de un error de SQLite que lanza el driver de Node (`code: 'ERR_SQLITE_ERROR'`, `errcode`). */
function extendedCodeOf(error: unknown): number | undefined {
  if (!(error instanceof Error)) {
    return undefined;
  }

  const { code, errcode } = error as Error & { code?: unknown; errcode?: unknown };

  return code === 'ERR_SQLITE_ERROR' && typeof errcode === 'number' ? errcode : undefined;
}

/** El código base (`errcode & 0xff`). */
function primaryCodeOf(error: unknown): number | undefined {
  const extended = extendedCodeOf(error);

  return extended === undefined ? undefined : extended & 0xff;
}

/**
 * Los códigos con que SQLite dice que el archivo de la base se movió después de abrirlo: SQLITE_READONLY_DBMOVED (1032,
 * https://www.sqlite.org/rescode.html#readonly_dbmoved) y, con el SQLite de Apple (el que usa bun en macOS),
 * SQLITE_IOERR_VNODE (6922), que da en su lugar.
 */
const DATABASE_MOVED_CODES: ReadonlySet<number> = new Set([1032, 6922]);

/**
 * SQLITE_READONLY_DBMOVED (1032) o SQLITE_IOERR_VNODE (6922), también envueltos en otro error (`cause`, como lo deja
 * `toLocalDataError`): la conexión quedó sobre un archivo que otro movió después de abrirlo (restaurar una copia aparta
 * la base), y SQLite no deja escribir en él. No es una carpeta de solo lectura ni un disco que falla: abriendo de nuevo
 * se escribe en la base que quedó (ARQ-37).
 */
export function isSqliteDatabaseMoved(error: unknown): boolean {
  const moved = (candidate: unknown) => DATABASE_MOVED_CODES.has(extendedCodeOf(candidate) ?? 0);

  return moved(error) || (error instanceof Error && moved(error.cause));
}

/**
 * SQLITE_READONLY (8) sin código extendido, también en `cause`: la conexión quedó en solo lectura al abrirla. En Windows
 * no siempre es un permiso: si otro proceso tiene agarrado el archivo en ese instante (otro ARCLI que cambia una base
 * dañada por la nueva, un antivirus, OneDrive), SQLite no espera y lo abre así (`winOpen` en os_win.c). Abriendo de nuevo
 * se escribe.
 */
export function isSqliteOpenedReadOnly(error: unknown): boolean {
  return extendedCodeOf(error) === 8 || (error instanceof Error && extendedCodeOf(error.cause) === 8);
}

/**
 * SQLITE_BUSY (5): otra conexión tiene la base y se puede volver a probar. SQLITE_LOCKED (6) no: es un conflicto
 * adentro de la misma conexión, que esperar no arregla.
 */
export function isSqliteBusy(error: unknown): boolean {
  return primaryCodeOf(error) === 5;
}

/**
 * Los errores con que SQLite dice, en Windows, que otro programa tiene abierto el `-journal`
 * (https://www.sqlite.org/rescode.html): SQLITE_CANTOPEN (14) al crearlo, SQLITE_IOERR_ACCESS (3338) al mirar si está y
 * SQLITE_IOERR_DELETE (2570) al borrar uno que quedó. SQLite ya reintenta un rato antes de darlos (`winRetryIoerr` en
 * os_win.c). Solo lo usa el turno (`database-lock.ts`): su base está vacía, así que cada `BEGIN EXCLUSIVE` crea su
 * `-journal` (escribe la página 1) y el `ROLLBACK` lo borra, y OneDrive o un antivirus pueden agarrarlo en el medio.
 */
const JOURNAL_TAKEN_CODES: ReadonlySet<number> = new Set([14, 3338, 2570]);

/** Si es uno de los errores de un `-journal` que otro programa tiene abierto (en Windows; ver `JOURNAL_TAKEN_CODES`). */
export function isSqliteJournalTaken(error: unknown): boolean {
  const extended = extendedCodeOf(error);

  return extended !== undefined && JOURNAL_TAKEN_CODES.has(extended);
}

/**
 * Por código base: 5 y 6 → `locked`; 11 y 26 → `damaged`; 10 y 14 → `unavailable`; 8 → `read-only`; 13 → `disk-full`;
 * 19 → `unique`. `undefined` si no es un error de SQLite o el código no está en la lista. El driver de Node los lanza con
 * `code: 'ERR_SQLITE_ERROR'` y el código extendido en `errcode`.
 */
export function classifySqliteError(error: unknown): SqliteErrorKind | undefined {
  const primary = primaryCodeOf(error);

  return primary === undefined ? undefined : KIND_BY_PRIMARY_CODE.get(primary);
}

/**
 * SQLITE_ERROR (1) por una tabla o columna que falta (`no such table: X`, `no such column: X`: SQLite no tiene un
 * código propio, va por el mensaje). Las sentencias de ARCLI son fijas y las prueban los tests contra el esquema: al
 * leer, que falte una es una base cambiada a mano que `quick_check` no ve (ARQ-38). No se usa al abrir ni al guardar:
 * ahí `damaged` haría que `save` apartara una base que puede estar buena. Lo que falta lo mira antes la apertura para
 * escribir (schema-repair.ts): crea vacía una tabla hija y da `damaged` si falta una columna.
 */
export function isSqliteMissingSchema(error: unknown): boolean {
  return primaryCodeOf(error) === 1 && /^no such (table|column):/.test((error as Error).message);
}
