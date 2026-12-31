import type { Clock } from '../../lib/time/clock';
import { QUICK_BUSY_TIMEOUT_MS } from '../../lib/time/times';
import type { LocalDataErrorReason } from '../../modules/local-data/local-data-error';

import { clientsDatabaseSpec } from './clients-database';
import { CLIENTS_MIGRATIONS } from './clients-schema';
import { createFreshDatabase } from './damaged';
import { type DatabaseSpec, openExistingDatabase, openOrCreateDatabase, toLocalDataError } from './database-file';
import { inImmediateTransaction, latestVersion, type MigrationContext, type SqliteMigration } from './migrations';
import { loadSqliteDriver, type SqliteConnection } from './sqlite-driver';
import { dailyBackup, readExistingDatabase } from './store-operations';
import { withWriteRetry, type WriteRetryOptions } from './write-retry';

/** Las opciones de los stores de clientes.db; el CLI las arma en src/cli/local-clients.ts. */
export interface ClientsDatabaseOptions {
  readonly clock: Clock;
  readonly cuit: string;
  /** La carpeta de datos (la de la config): la base va en `datos/<CUIT>/clientes.db`. */
  readonly dataDirectory: string;
  /** La versión de ARCLI que escribe, para `metadatos`, `migraciones` y cada fila. */
  readonly version: string;
  /**
   * La copia diaria de clientes.db (la primera escritura de cada día argentino), en `datos/<CUIT>/copias/`. Sin
   * indicar, apagada hasta que se conecte la clave de config `copias` (LIBRO-1 PR 2). La de antes de migrar se hace
   * siempre.
   */
  readonly backups?: { readonly enabled: boolean };
  /**
   * Si la copia diaria falla, lo guardado vale igual y se avisa acá con la razón (la de `LocalDataError`), para que
   * quien llama lo diga. Sin indicar, no se avisa.
   */
  readonly onBackupFailed?: (failure: { readonly reason: LocalDataErrorReason }) => void;
  /**
   * A la base le faltaban esas tablas (alguien las borró) y al escribir se volvieron a crear vacías (schema-repair.ts):
   * lo que tenían se recupera solo volviendo a una copia, así que se avisa acá. Sin indicar, no se avisa.
   */
  readonly onTablesRestored?: (tables: readonly string[]) => void;
  /**
   * La base está tomada por otro proceso y una operación la va a volver a intentar (después del primer intento): para
   * avisar que se espera, como en la de comprobantes.
   */
  readonly onWaiting?: () => void;
  /** @internal Solo tests: la espera de cada sentencia si la base está tomada, por intento, en ms. */
  readonly busyTimeoutMs?: number;
  /** @internal Solo tests: el reintento con la base tomada, para no esperar los 30 s. */
  readonly writeRetry?: WriteRetryOptions;
  /** @internal Solo tests: pasos que se corren después de los del esquema (una "menor" de prueba). */
  readonly extraMigrations?: readonly SqliteMigration[];
}

export interface WriteContext extends MigrationContext {
  readonly schema: number;
}

interface ClientsDatabaseAccess {
  /** Sin base, `undefined` y no crea nada. */
  readonly read: <T>(query: (connection: SqliteConnection) => T) => Promise<T | undefined>;
  /**
   * Una escritura en un `BEGIN IMMEDIATE`, con la copia diaria después del COMMIT. Sin base, la crea; con `whenMissing`,
   * no: es lo que devuelve (o lanza). `quick`: un intento, con una espera corta y sin avisar que se espera (`touch`).
   */
  readonly write: <T>(
    work: (connection: SqliteConnection, writeContext: WriteContext) => T,
    whenMissing?: () => T,
    options?: { readonly quick?: boolean },
  ) => Promise<T>;
}

/**
 * Leer y escribir clientes.db (`datos/<CUIT>/clientes.db`, compartida entre entornos), para los stores de sus tablas: el
 * de clientes y el de ítems. No abre nada al armarse: cada operación abre, hace lo suyo y cierra, y se reintenta entera
 * si la base está tomada. Una base dañada no se aparta ni se repone (da `damaged`): eso es de comprobantes.db, que tiene
 * de dónde reponerse sin perder lo emitido.
 */
export function clientsDatabaseAccess(options: ClientsDatabaseOptions): ClientsDatabaseAccess {
  const migrations = [...CLIENTS_MIGRATIONS, ...(options.extraMigrations ?? [])];
  const spec = (): DatabaseSpec => clientsDatabaseSpec(options, migrations);

  const context = (): WriteContext => ({
    now: options.clock.now().toISOString(),
    schema: latestVersion(migrations),
    version: options.version,
  });

  const retry: WriteRetryOptions = { ...options.writeRetry, onRetry: options.onWaiting ?? options.writeRetry?.onRetry };

  const read = <T>(query: (connection: SqliteConnection) => T): Promise<T | undefined> =>
    readExistingDatabase(spec(), context, query, retry);

  async function write<T>(
    work: (connection: SqliteConnection, writeContext: WriteContext) => T,
    whenMissing?: () => T,
    { quick = false }: { readonly quick?: boolean } = {},
  ): Promise<T> {
    const base = spec();
    const databaseSpec = quick ? { ...base, busyTimeoutMs: Math.min(base.busyTimeoutMs, QUICK_BUSY_TIMEOUT_MS) } : base;
    const retryOptions: WriteRetryOptions = quick ? { ...retry, budgetMs: 0, onRetry: undefined } : retry;
    const driver = await loadSqliteDriver();

    return withWriteRetry(async () => {
      const writeContext = context();
      const connection =
        whenMissing === undefined
          ? await openOrCreateDatabase(
              driver,
              databaseSpec,
              writeContext,
              () => createFreshDatabase(driver, databaseSpec, writeContext),
              options.onTablesRestored,
            )
          : await openExistingDatabase(driver, databaseSpec, writeContext, {
              onTablesRestored: options.onTablesRestored,
              restoreMissingTables: true,
            });

      if (connection === undefined) {
        return (whenMissing as () => T)();
      }

      try {
        const result = inImmediateTransaction(connection, () => work(connection, writeContext));

        if (options.backups?.enabled) {
          const { backupFailed } = dailyBackup(connection, databaseSpec, new Date(writeContext.now));

          if (backupFailed !== undefined) {
            options.onBackupFailed?.(backupFailed);
          }
        }

        return result;
      } catch (error) {
        throw toLocalDataError(error);
      } finally {
        connection.close();
      }
    }, retryOptions);
  }

  return { read, write };
}
