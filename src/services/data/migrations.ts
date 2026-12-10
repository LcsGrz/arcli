import type { SqliteConnection } from './sqlite-driver';

/**
 * Un paso del esquema de una base: lleva `user_version` a `version` (`1000 * mayor + menor`). Se corre adentro de un
 * `BEGIN IMMEDIATE`, con la versión releída adentro.
 */
export interface SqliteMigration {
  readonly version: number;
  /**
   * `schema` dice qué tiene la base: un paso que cambia datos no puede leer una tabla o columna que se perdió (las tablas
   * se reponen después de migrar, schema-repair.ts, y sin la tabla principal la base es `damaged`). Sin él, se supone
   * que está todo.
   */
  up(exec: (sql: string) => void, schema?: MigrationSchema): void;
}

/** Lo que un paso puede preguntar de la base antes de cambiar datos. */
interface MigrationSchema {
  /** Si la tabla existe y tiene todas esas columnas. */
  hasColumns(table: string, columns: readonly string[]): boolean;
}

function connectionSchema(connection: SqliteConnection): MigrationSchema {
  return {
    hasColumns: (table, columns) => {
      const present = new Set(
        connection.all('SELECT name FROM pragma_table_info(:table)', { table }).map(({ name }) => String(name)),
      );

      return present.size > 0 && columns.every((column) => present.has(column));
    },
  };
}

/** Quién migra y cuándo: va a la tabla `migraciones`. */
export interface MigrationContext {
  /** ISO UTC. */
  readonly now: string;
  /** La versión de ARCLI. */
  readonly version: string;
}

/** `user_version = 1000 * mayor + menor`. Una menor solo suma; todo lo demás es una mayor. */
const MAJOR_FACTOR = 1000;

/** La tabla de los pasos aplicados: igual en todas las versiones, así que `migrate` la vuelve a crear si falta. */
const MIGRATIONS_TABLE_DDL =
  'CREATE TABLE migraciones (esquema INTEGER PRIMARY KEY, aplicada_el TEXT NOT NULL, version_arcli TEXT NOT NULL, copia TEXT) STRICT;';

/**
 * Las tablas que tienen todas las bases: de quién es (`metadatos`: base, CUIT, entorno, cuándo y con qué versión se
 * creó) y qué pasos se le aplicaron (`migraciones`).
 */
export const DATABASE_HOUSEKEEPING_DDL = `
CREATE TABLE metadatos (clave TEXT PRIMARY KEY, valor TEXT NOT NULL) STRICT;
${MIGRATIONS_TABLE_DDL}
`;

function hasMigrationsTable(connection: SqliteConnection): boolean {
  return (
    connection.get("SELECT 1 AS esta FROM sqlite_master WHERE type = 'table' AND name = 'migraciones'") !== undefined
  );
}

export function schemaMajor(version: number): number {
  return Math.floor(version / MAJOR_FACTOR);
}

/** La última versión que conocen los pasos. */
export function latestVersion(migrations: readonly SqliteMigration[]): number {
  return migrations.reduce((latest, { version }) => Math.max(latest, version), 0);
}

export function readUserVersion(connection: SqliteConnection): number {
  return Number(connection.get('PRAGMA user_version')?.user_version ?? 0);
}

/** `BEGIN IMMEDIATE`, `work` y `COMMIT`; si algo falla, `ROLLBACK` y el error sale como vino. */
export function inImmediateTransaction<T>(connection: SqliteConnection, work: () => T): T {
  return inTransaction(connection, 'BEGIN IMMEDIATE', work);
}

/**
 * Varias lecturas que ven la misma base: `BEGIN` diferido toma el lock compartido en la primera y lo tiene hasta el
 * final, así que otro proceso no puede confirmar una escritura en el medio. Como `inImmediateTransaction`.
 */
export function inReadTransaction<T>(connection: SqliteConnection, work: () => T): T {
  return inTransaction(connection, 'BEGIN', work);
}

function inTransaction<T>(connection: SqliteConnection, begin: 'BEGIN IMMEDIATE' | 'BEGIN', work: () => T): T {
  connection.exec(begin);

  try {
    const result = work();

    connection.exec('COMMIT');

    return result;
  } catch (error) {
    try {
      connection.exec('ROLLBACK');
    } catch {
      // SQLite ya la deshizo (un error de disco o de memoria la cierra solo): el error que importa es el de arriba.
    }

    throw error;
  }
}

/**
 * Aplica, sin abrir una transacción, los pasos posteriores a `from`, en orden: cada uno queda en `migraciones` (con la
 * copia de antes, si la hubo) y en `user_version`. Lo usa quien ya tiene la transacción (crear la base, `migrate`).
 */
export function applyMigrations(
  connection: SqliteConnection,
  migrations: readonly SqliteMigration[],
  from: number,
  context: MigrationContext,
  copy: string | null = null,
): void {
  for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
    if (migration.version <= from) {
      continue;
    }

    migration.up((sql) => connection.exec(sql), connectionSchema(connection));
    connection.run(
      'INSERT INTO migraciones (esquema, aplicada_el, version_arcli, copia) VALUES (:esquema, :aplicada_el, :version_arcli, :copia)',
      { aplicada_el: context.now, copia: copy, esquema: migration.version, version_arcli: context.version },
    );
    // PRAGMA no acepta parámetros: el número sale de los pasos, que son código, no de una entrada.
    connection.exec(`PRAGMA user_version = ${Math.trunc(migration.version)}`);
  }
}

/**
 * Lleva la base a la última versión de los pasos, en un `BEGIN IMMEDIATE` y con la versión releída adentro: si otro
 * proceso migró mientras se esperaba, no se repite nada. Una base más nueva (otra menor) no se baja.
 *
 * Antes, `backup.take` hace la copia de la base como está (`VACUUM INTO` no corre adentro de una transacción) y
 * devuelve cómo se llama, para `migraciones.copia`. Si la copia falla, lanza y no se migra. Si adentro de la
 * transacción la versión ya no es la de la copia (otro proceso migró en el medio), esa copia puede ser del esquema
 * nuevo: se descarta (`backup.discard`) y, si falta algún paso, se vuelve a empezar. Si la transacción lanza, el error
 * sale como vino y la copia se descarta solo si se puede leer que la base sigue en `from` y no la anotó
 * (`copyIsOrphan`). Quien migra aplica la retención después (`backup.settle`), sabiendo cuál es la suya.
 *
 * Sin la tabla `migraciones` (alguien la borró) el paso no se podría anotar y fallaría en cada escritura, antes de
 * llegar a reponer tablas: se vuelve a crear vacía en la misma transacción. Es la historia de los pasos, sin datos de
 * nadie; como se perdió qué copias anotaba, esa vez no se aplica la retención (no se borra ninguna copia de antes de
 * migrar por no estar anotada).
 */
export function migrate(
  connection: SqliteConnection,
  migrations: readonly SqliteMigration[],
  context: MigrationContext,
  backup: MigrationBackup,
): void {
  for (let round = 1; ; round += 1) {
    // Una sola lectura por vuelta (ARQ-29, CI de #319): con dos (una para ver si falta y otra para `from`), si otro
    // migraba entre ellas `from` ya era la última, la copia salía del esquema nuevo, adentro no había paso que aplicar
    // (pero la versión coincidía) y quedaba sin descartar como `-antes-de`.
    const from = readUserVersion(connection);

    if (from >= latestVersion(migrations)) {
      return;
    }

    const copy = backup.take();
    let migrated: boolean;
    let historyLost = false;

    try {
      migrated = inImmediateTransaction(connection, () => {
        if (readUserVersion(connection) !== from) {
          return false;
        }

        if (!hasMigrationsTable(connection)) {
          connection.exec(MIGRATIONS_TABLE_DDL);
          historyLost = true;
        }

        applyMigrations(connection, migrations, from, context, copy);

        return true;
      });
    } catch (error) {
      if (copyIsOrphan(connection, from, copy)) {
        backup.discard(copy);
      }

      throw error;
    }

    if (migrated) {
      if (!historyLost) {
        backup.settle();
      }

      return;
    }

    backup.discard(copy);

    if (round >= MIGRATION_ROUNDS) {
      return;
    }
  }
}

/**
 * Después de que la transacción de `migrate` lanzó (ARQ-29): si la base sigue en `from` y `migraciones` no nombra la
 * copia, la transacción se deshizo (un `locked` en el COMMIT, un paso que falla) y la copia no protege nada que la base
 * no tenga; sin descartarla se juntarían copias sin anotar, que la retención no cuenta. Si el COMMIT confirmó pero dio
 * error (`SQLITE_IOERR` al sincronizar la carpeta después de borrar el `-journal`) la copia está anotada; si el
 * ROLLBACK falló o no se puede leer, no se sabe: en esos casos queda, porque una copia de más es mejor que perder la
 * anotada. Sin la tabla `migraciones` (la borraron y la transacción que la volvía a crear se deshizo) nada la anota:
 * es huérfana, y sin descartarla quedaría una por intento.
 */
function copyIsOrphan(connection: SqliteConnection, from: number, copy: string): boolean {
  try {
    if (readUserVersion(connection) !== from) {
      return false;
    }
  } catch {
    return false;
  }

  try {
    return connection.get('SELECT 1 AS anotada FROM migraciones WHERE copia = :copia', { copia: copy }) === undefined;
  } catch {
    try {
      return !hasMigrationsTable(connection);
    } catch {
      return false;
    }
  }
}

/** Las vueltas de `migrate` si otros procesos migran en el medio: cada una avanza la versión, así que alcanzan pocas. */
const MIGRATION_ROUNDS = 3;

/** La copia de antes de migrar: hacerla, descartarla si no sirvió y aplicar la retención. */
export interface MigrationBackup {
  take(): string;
  discard(copy: string): void;
  settle(): void;
}
