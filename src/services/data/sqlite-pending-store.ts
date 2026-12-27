import { randomUUID } from 'node:crypto';

import type { Clock } from '../../lib/time/clock';
import { PENDING_BUSY_TIMEOUT_MS } from '../../lib/time/times';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { LocalDataError } from '../../modules/local-data/local-data-error';
import { saleKeyText } from '../../modules/pending/pending-request';
import type {
  PendingEvent,
  PendingOutcome,
  PendingRef,
  PendingStore,
  StoredPending,
} from '../../modules/pending/pending-store';
import {
  asRead,
  decideEvent,
  decideTake,
  emptied,
  findAlike,
  idsToEmpty,
  isInQueue,
  newPending,
  oldestFirst,
  scheduledOf,
} from '../../modules/pending/pending-transitions';
import { nextInSeries } from '../../modules/pending/scheduled-series';
import type { LocalDataRecovery } from '../../modules/vouchers/voucher-record-store';

import { openRecoveringDatabase } from './damaged';
import { type DatabaseSpec, openExistingDatabase, toLocalDataError } from './database-file';
import { inImmediateTransaction, type MigrationContext, type SqliteMigration } from './migrations';
import { pendingDatabaseSpec } from './pending-database';
import {
  findPending,
  insertPending,
  readFullPendings,
  readOpenPendings,
  readPendingsByKey,
  readPendingsByStart,
  readRivals,
  updatePending,
} from './pending-rows';
import { PENDING_MIGRATIONS } from './pending-schema';
import { validateNewPending, validatePendingEvent } from './pending-validation';
import { loadSqliteDriver, type SqliteConnection, type SqliteDriver } from './sqlite-driver';
import { readExistingDatabase } from './store-operations';
import { withWriteRetry, type WriteRetryOptions } from './write-retry';

export interface SqlitePendingStoreOptions {
  readonly clock: Clock;
  readonly cuit: string;
  /** La carpeta de datos (la de la config): la base va en `datos/<CUIT>/<entorno>/pendientes.db`. */
  readonly dataDirectory: string;
  readonly environment: ArcliEnvironment;
  /** La versión de ARCLI que escribe. */
  readonly version: string;
  /**
   * La base estaba dañada (o se había perdido) y al escribir se apartó y se creó vacía: lo que había en la cola ya no
   * se ve, y hay que avisar que se revise en ARCA. Obligatorio: perder la cola sin avisar no puede ser un olvido.
   */
  readonly onRecovered: (recovered: LocalDataRecovery) => void;
  /** Faltaba la tabla y se volvió a crear vacía: la cola se perdió igual, sin una base apartada. */
  readonly onTablesRestored: (tables: readonly string[]) => void;
  /** La base está tomada por otro proceso y se la va a volver a intentar. */
  readonly onWaiting?: () => void;
  /**
   * Para la emisión, con el número ya pedido: si la base está tomada espera `PENDING_BUSY_TIMEOUT_MS` en total, y no hasta
   * `WRITE_RETRY_BUDGET_MS`. Son intentos cortos con pausas que no bloquean el proceso: un Ctrl+C se atiende mientras se
   * espera. La pausa va siempre después de un intento que falló: entre guardar y volver, ninguna señal se atiende.
   */
  readonly responsive?: boolean;
  /** Un solo intento: si la base sigue tomada, `locked` enseguida. Para la limpieza, que puede esperar a otra corrida. */
  readonly singleAttempt?: boolean;
  /** @internal Solo tests: la espera de cada sentencia si la base está tomada, por intento, en ms. */
  readonly busyTimeoutMs?: number;
  /** @internal Solo tests: el reintento con la base tomada, para no esperar los 30 s. */
  readonly writeRetry?: WriteRetryOptions;
  /** @internal Solo tests: pasos que se corren después de los del esquema (una "menor" de prueba). */
  readonly extraMigrations?: readonly SqliteMigration[];
}

/**
 * La cola de pendientes en SQLite, una base por CUIT y entorno. Como los otros stores: cada operación abre, hace lo suyo
 * y cierra. Cada cambio lee y escribe la fila en el mismo `BEGIN IMMEDIATE`, así que de dos procesos que toman el mismo
 * pendiente gana uno. Una base dañada se aparta y se crea vacía al escribir; leerla o vaciar los cerrados da error sin
 * tocarla.
 */
export function openSqlitePendingStore(options: SqlitePendingStoreOptions): PendingStore {
  const migrations = [...PENDING_MIGRATIONS, ...(options.extraMigrations ?? [])];
  const spec = (): DatabaseSpec => pendingDatabaseSpec(options, migrations);
  const context = (): MigrationContext => ({ now: options.clock.now().toISOString(), version: options.version });
  const retry: WriteRetryOptions = {
    ...options.writeRetry,
    onRetry: options.onWaiting ?? options.writeRetry?.onRetry,
    ...(options.responsive ? { budgetMs: PENDING_BUSY_TIMEOUT_MS } : {}),
    ...(options.singleAttempt ? { budgetMs: 0 } : {}),
  };

  const read = <T>(query: (connection: SqliteConnection) => T): Promise<T | undefined> =>
    readExistingDatabase(spec(), context, query, retry);

  async function openForWriting(driver: SqliteDriver): Promise<SqliteConnection> {
    const { connection } = await openRecoveringDatabase(
      driver,
      spec(),
      context(),
      options.onRecovered,
      options.onTablesRestored,
    );

    return connection;
  }

  /** Para cambiar lo que ya está: sin base no crea nada (`undefined`); dañada, la aparta y crea la vacía. */
  async function openForChanging(driver: SqliteDriver): Promise<SqliteConnection | undefined> {
    try {
      return await openExistingDatabase(driver, spec(), context(), {
        onTablesRestored: options.onTablesRestored,
        restoreMissingTables: true,
      });
    } catch (error) {
      if (error instanceof LocalDataError && error.reason === 'damaged') {
        return openForWriting(driver);
      }

      throw error;
    }
  }

  /** Para vaciar los cerrados, que es limpieza: una dañada, o sin su tabla, da el error y queda como está. */
  const openForCleaning = (driver: SqliteDriver) => openExistingDatabase(driver, spec(), context());

  async function write<T, C extends SqliteConnection | undefined>(
    open: (driver: SqliteDriver) => Promise<C>,
    work: (connection: SqliteConnection, now: Date) => T,
  ): Promise<T | (undefined extends C ? undefined : never)> {
    const driver = await loadSqliteDriver();

    return withWriteRetry(async () => {
      const connection = await open(driver);

      if (connection === undefined) {
        return undefined as undefined extends C ? undefined : never;
      }

      try {
        // El reloj, ya con la base tomada: esperar a otro proceso no puede dejar un momento viejo.
        return inImmediateTransaction(connection, () => work(connection, options.clock.now()));
      } catch (error) {
        throw toLocalDataError(error);
      } finally {
        connection.close();
      }
    }, retry);
  }

  /** Lee el pendiente, decide y guarda, sin que otro escriba en el medio. Si se repite, también el del mes que viene. */
  async function changeOne(
    ref: PendingRef,
    decide: (stored: StoredPending | undefined, now: Date, connection: SqliteConnection) => PendingOutcome,
  ): Promise<PendingOutcome> {
    const outcome = await write(openForChanging, (connection, now) => {
      const stored = findPending(connection, ref.id);
      const decided = decide(stored, now, connection);

      if (stored && decided.kind === 'done') {
        const next = nextInSeries(stored, decided.pending, now);

        updatePending(connection, decided.pending, options.version);

        // El id sale de la serie y del mes: si ya está, es ese.
        if (next && !findPending(connection, next.id)) {
          insertPending(connection, next, options.version);
        }
      }

      return decided;
    });

    return outcome ?? { kind: 'not-found' };
  }

  function decideRecord(
    stored: StoredPending | undefined,
    ref: PendingRef,
    event: PendingEvent,
    now: Date,
    connection: SqliteConnection,
  ): PendingOutcome {
    const others = stored && event.hecho === 'emitido' ? readRivals(connection, stored, event.cae) : [];

    return decideEvent(stored, ref, event, others, now);
  }

  return {
    async check(ref, event) {
      validatePendingEvent(event);

      const outcome = await read((connection) =>
        decideRecord(findPending(connection, ref.id), ref, event, options.clock.now(), connection),
      );

      return outcome?.kind ?? 'not-found';
    },

    async create(pending) {
      validateNewPending(pending);

      return write(openForWriting, (connection, now) => {
        const created = newPending(pending, randomUUID(), now);

        insertPending(connection, created, options.version);

        return created;
      });
    },

    async emptyClosed() {
      const count = await write(openForCleaning, (connection, now) => {
        const all = readFullPendings(connection);
        const ids = new Set(idsToEmpty(all, now));

        all
          .filter(({ id }) => ids.has(id))
          .forEach((pending) => updatePending(connection, emptied(pending, now), options.version));

        return ids.size;
      });

      return count ?? 0;
    },

    async find(id) {
      const pending = await read((connection) => findPending(connection, id));

      return pending && asRead(pending, options.clock.now());
    },

    async findAlike(keys) {
      const stored = (await read((connection) => readPendingsByKey(connection, keys.map(saleKeyText)))) ?? [];

      return findAlike(stored, keys, options.clock.now());
    },

    async findByStart(start) {
      const found = (await read((connection) => readPendingsByStart(connection, start))) ?? [];
      const now = options.clock.now();

      return found.map((pending) => asRead(pending, now));
    },

    async list() {
      const now = options.clock.now();
      const open = (await read(readOpenPendings)) ?? [];

      return open
        .map((pending) => asRead(pending, now))
        .filter(isInQueue)
        .sort(oldestFirst);
    },

    listScheduled: async () => scheduledOf((await read(readOpenPendings)) ?? [], options.clock.now()),

    async record(ref, event) {
      validatePendingEvent(event);

      return changeOne(ref, (stored, now, connection) => decideRecord(stored, ref, event, now, connection));
    },

    take: (ref, solicitud) => changeOne(ref, (stored, now) => decideTake(stored, ref, solicitud, now)),
  };
}
