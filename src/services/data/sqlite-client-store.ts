import { randomUUID } from 'node:crypto';

import type { Clock } from '../../lib/time/clock';
import { clientAlreadyExistsError, clientChangedError, clientNotFoundError } from '../../modules/clients/client-errors';
import { clientMatchesSearch, normalizeClientAlias, parseClientRef } from '../../modules/clients/client-rules';
import type { ClientData, ClientStore, StoredClient } from '../../modules/clients/client-store';
import type { LocalDataErrorReason } from '../../modules/local-data/local-data-error';

import {
  clearAllContacts,
  clearedAssignments,
  CLIENT_COLUMNS,
  DATA_ASSIGNMENTS,
  DATA_INSERT,
  dataParameters,
  decodeClient,
  readContacts,
  writeContacts,
} from './client-rows';
import { applyClientChanges, validateClient, validateClientChanges } from './client-validation';
import { clientsDatabaseSpec } from './clients-database';
import { CLIENTS_MIGRATIONS } from './clients-schema';
import { createFreshDatabase } from './damaged';
import { type DatabaseSpec, openExistingDatabase, openOrCreateDatabase, toLocalDataError } from './database-file';
import { inImmediateTransaction, latestVersion, type MigrationContext, type SqliteMigration } from './migrations';
import { loadSqliteDriver, type SqliteConnection } from './sqlite-driver';
import { dailyBackup, readExistingDatabase } from './store-operations';
import { withWriteRetry, type WriteRetryOptions } from './write-retry';

/** Las opciones de `openSqliteClientStore`; el CLI las arma en src/cli/local-clients.ts. */
export interface SqliteClientStoreOptions {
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

/**
 * La espera de SQLite en la escritura rápida (`touch`), en ms: lo que tarda otro ARCLI en un guardado común, no lo que
 * dura una base tomada de verdad (eso lo espera el resto de las escrituras, hasta `WRITE_RETRY_BUDGET_MS`).
 */
const QUICK_BUSY_TIMEOUT_MS = 250;

interface WriteContext extends MigrationContext {
  readonly schema: number;
}

type Row = Readonly<Record<string, unknown>>;

/** Uno vigente por id, con sus contactos. */
function findActive(connection: SqliteConnection, id: string): StoredClient | undefined {
  const row = connection.get(`SELECT ${CLIENT_COLUMNS} FROM clientes WHERE id = :id AND borrado_el IS NULL`, { id });

  return row === undefined ? undefined : decodeClient(row, readContacts(connection, id).get(id));
}

/** El primero vigente que cumple `where` (una columna única entre los vigentes), con sus contactos. */
function findActiveBy(connection: SqliteConnection, where: string, parameters: Record<string, string>) {
  const row: Row | undefined = connection.get(
    `SELECT ${CLIENT_COLUMNS} FROM clientes WHERE ${where} AND borrado_el IS NULL ORDER BY tipo_documento LIMIT 1`,
    parameters,
  );

  return row === undefined ? undefined : findActive(connection, String(row.id));
}

/**
 * El documento o el alias ya los tiene otro vigente: `CLIENT_ALREADY_EXISTS` con el campo. Se mira con un SELECT
 * adentro del `BEGIN IMMEDIATE` (nadie escribe en el medio), antes de escribir, para decir cuál de los dos es; los
 * índices únicos parciales lo garantizan igual.
 */
function checkUnique(connection: SqliteConnection, client: ClientData, ownId: string | null): void {
  const other = (where: string, parameters: Record<string, number | string>) =>
    connection.get(
      `SELECT id FROM clientes WHERE ${where} AND borrado_el IS NULL AND (:propio IS NULL OR id <> :propio)`,
      {
        ...parameters,
        propio: ownId,
      },
    );

  // Solo el número, sin el tipo: un CUIT y un CUIL con el mismo número son la misma persona, y `<cliente>` busca por
  // número (el índice de la v1 es por tipo y número, así que esto lo controla el código).
  if (
    client.numeroDocumento !== undefined &&
    other('numero_documento = :numero_documento', { numero_documento: client.numeroDocumento })
  ) {
    throw clientAlreadyExistsError('documento');
  }

  if (client.alias !== undefined && other('alias = :alias', { alias: client.alias })) {
    throw clientAlreadyExistsError('alias');
  }
}

/** Las columnas de quién y con qué esquema escribió la fila. */
const versionParameters = (context: WriteContext) => ({ esquema: context.schema, version: context.version });

/**
 * El `actualizado_el` de un cambio: la hora del reloj o, si no avanzó desde el anterior (dos cambios en el mismo ms,
 * o el reloj volvió atrás), un ms después. Así dos cambios nunca dejan el mismo valor y el control de concurrencia
 * de `update` no se engaña.
 */
function nextUpdatedAt(now: string, previous: string): string {
  return Date.parse(now) > Date.parse(previous) ? now : new Date(Date.parse(previous) + 1).toISOString();
}

/**
 * Los clientes de un CUIT en SQLite (`datos/<CUIT>/clientes.db`, compartida entre entornos). Como el store de
 * comprobantes: no abre nada al armarse, cada operación abre, hace lo suyo y cierra, y se reintenta entera si la base
 * está tomada. `create` crea la base; leer, `update`, `remove` y `touch` sin base no crean nada. Una base dañada no se
 * aparta ni se repone (da `damaged`): eso es de comprobantes.db, que tiene de dónde reponerse sin perder lo emitido.
 * Los cambios no borran filas: eliminar marca `borrado_el` y vacía los datos, con `secure_delete` (clients-database.ts).
 */
export function openSqliteClientStore(options: SqliteClientStoreOptions): ClientStore {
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

  /**
   * Una escritura en un `BEGIN IMMEDIATE`, con la copia diaria después del COMMIT. Sin base, `create` la crea; si no,
   * `whenMissing` dice qué devolver (o lanza) sin crear nada.
   */
  async function write<T>(
    work: (connection: SqliteConnection, writeContext: WriteContext) => T,
    whenMissing?: () => T,
    { quick = false }: { readonly quick?: boolean } = {},
  ): Promise<T> {
    const base = spec();
    // Rápida: un intento, con una espera corta de SQLite y sin avisar que se espera (el último uso, `touch`).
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

  /** Uno vigente por id, o `CLIENT_NOT_FOUND` (también sin base). */
  const existing = (connection: SqliteConnection, id: string) => {
    const found = findActive(connection, id);

    if (found === undefined) {
      throw clientNotFoundError(id);
    }

    return found;
  };
  const notFound = (id: string) => () => {
    throw clientNotFoundError(id);
  };

  const findById = (id: string) => read((connection) => findActive(connection, id.toLowerCase()));

  const findByAlias = async (alias: string) => {
    const normalized = normalizeClientAlias(alias);

    return normalized.ok
      ? read((connection) => findActiveBy(connection, 'alias = :alias', { alias: normalized.value }))
      : undefined;
  };

  const findByDocument = (numeroDocumento: string) =>
    read((connection) =>
      findActiveBy(connection, 'numero_documento = :numero_documento', { numero_documento: numeroDocumento }),
    );

  return {
    async create(data) {
      const client = validateClient(data);

      return write((connection, writeContext) => {
        checkUnique(connection, client, null);

        const id = randomUUID();

        connection.run(
          `INSERT INTO clientes (id, ${DATA_INSERT.columns}, creado_el, actualizado_el,
            version_arcli_guardado, version_arcli_actualizado, esquema_guardado, esquema_actualizado)
          VALUES (:id, ${DATA_INSERT.values}, :ahora, :ahora, :version, :version, :esquema, :esquema)`,
          { ...dataParameters(client), ...versionParameters(writeContext), ahora: writeContext.now, id },
        );
        writeContacts(connection, id, client, writeContext);

        return existing(connection, id);
      });
    },

    findByAlias,
    findByDocument,
    findById,

    async list(filter = '') {
      const clients = await read((connection) => {
        const contacts = readContacts(connection);

        return connection
          .all(
            `SELECT ${CLIENT_COLUMNS} FROM clientes WHERE borrado_el IS NULL
            ORDER BY ultimo_uso_el IS NULL, ultimo_uso_el DESC, nombre_busqueda IS NULL, nombre_busqueda, id`,
          )
          .map((row) => decodeClient(row, contacts.get(String(row.id))));
      });

      return (clients ?? []).filter((client) => clientMatchesSearch(client, filter));
    },

    async remove(rawId) {
      const id = rawId.toLowerCase();

      await write((connection, writeContext) => {
        existing(connection, id);
        clearAllContacts(connection, id, writeContext);
        connection.run(
          `UPDATE clientes SET ${clearedAssignments(connection, 'clientes')}, borrado_el = :ahora, actualizado_el = :ahora,
            version_arcli_actualizado = :version, esquema_actualizado = :esquema
          WHERE id = :id AND borrado_el IS NULL`,
          { ...versionParameters(writeContext), ahora: writeContext.now, id },
        );
      }, notFound(id));
    },

    async resolve(ref) {
      const parsed = parseClientRef(ref);
      const found =
        parsed.kind === 'id'
          ? await findById(parsed.value)
          : parsed.kind === 'document'
            ? await findByDocument(parsed.value)
            : await findByAlias(parsed.value);

      if (found === undefined) {
        throw clientNotFoundError(ref.trim());
      }

      return found;
    },

    // Se anota después del CAE, dentro de la emisión: con la base tomada falla enseguida (y se avisa), no espera.
    async touch(rawId) {
      const id = rawId.toLowerCase();

      await write(
        (connection, writeContext) => {
          const { changes } = connection.run(
            'UPDATE clientes SET ultimo_uso_el = :ahora WHERE id = :id AND borrado_el IS NULL',
            { ahora: writeContext.now, id },
          );

          if (changes === 0) {
            throw clientNotFoundError(id);
          }
        },
        notFound(id),
        { quick: true },
      );
    },

    async update(rawId, changes, { expectedUpdatedAt }) {
      const id = rawId.toLowerCase();

      validateClientChanges(changes);

      return write((connection, writeContext) => {
        const stored = existing(connection, id);

        if (stored.updatedAt !== expectedUpdatedAt) {
          throw clientChangedError();
        }

        const { updatedAt } = stored;
        const client = validateClient(applyClientChanges(stored, changes));

        checkUnique(connection, client, id);
        connection.run(
          `UPDATE clientes SET ${DATA_ASSIGNMENTS}, actualizado_el = :ahora,
            version_arcli_actualizado = :version, esquema_actualizado = :esquema
          WHERE id = :id AND actualizado_el = :anterior AND borrado_el IS NULL`,
          {
            ...dataParameters(client),
            ...versionParameters(writeContext),
            ahora: nextUpdatedAt(writeContext.now, updatedAt),
            anterior: updatedAt,
            id,
          },
        );
        writeContacts(connection, id, client, writeContext);

        return existing(connection, id);
      }, notFound(id));
    },
  };
}
