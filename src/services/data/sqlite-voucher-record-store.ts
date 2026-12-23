import { basename, dirname, join } from 'node:path';

import type { Clock } from '../../lib/time/clock';
import { DEFAULT_BUSY_TIMEOUT_MS, RESPONSIVE_BUSY_TIMEOUT_MS } from '../../lib/time/times';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { resolveLocalDataFiles } from '../../modules/local-data/local-data-files';
import {
  type ImportCandidate,
  type ImportOutcome,
  isImportRecord,
  planImport,
  type SavedVouchers,
} from '../../modules/vouchers/voucher-import.plan';
import type {
  LocalDataRecovery,
  SaveOutcome,
  SaveSideEffects,
  StoredVoucherRecord,
  VoucherImportStore,
  VoucherNumber,
  VoucherRecord,
  VoucherRecordStore,
} from '../../modules/vouchers/voucher-record-store';

import { openRecoveringDatabase } from './damaged';
import { type DatabaseSpec, toLocalDataError } from './database-file';
import { inImmediateTransaction, latestVersion, type MigrationContext, type SqliteMigration } from './migrations';
import { loadSqliteDriver, type SqliteConnection } from './sqlite-driver';
import { dailyBackup, readExistingDatabase } from './store-operations';
import { correctionChanges, readCorrectable } from './voucher-record-correction';
import { markIncompleteAfterLostTables } from './voucher-record-lost-tables';
import { readPeriod } from './voucher-record-period';
import { decodeRecord } from './voucher-record-read';
import { readReceivers } from './voucher-record-receivers';
import { completeRecord, insertRecord, lacksFromImport, RECORD_COLUMNS } from './voucher-record-rows';
import {
  validateArcliCorrection,
  validateClientLink,
  validateLastNumber,
  validatePeriod,
  validateRecord,
} from './voucher-record-validation';
import { VOUCHERS_MIGRATIONS } from './vouchers-schema';
import { withWriteRetry, type WriteRetryOptions } from './write-retry';

export interface SqliteVoucherRecordStoreOptions {
  readonly clock: Clock;
  readonly cuit: string;
  /** La carpeta de datos (la de la config): la base va en `datos/<CUIT>/<entorno>/comprobantes.db`. */
  readonly dataDirectory: string;
  readonly environment: ArcliEnvironment;
  /** La versión de ARCLI que escribe, para `metadatos`, `migraciones` y cada fila. */
  readonly version: string;
  /**
   * Las copias diarias (la primera escritura de cada día argentino). Sin indicar, apagadas hasta que LIBRO-1 conecte la
   * clave de config `copias`. La de antes de migrar se hace siempre, aunque `enabled` sea `false`.
   */
  readonly backups?: { readonly enabled: boolean };
  /**
   * La base está tomada por otro proceso y una operación la va a volver a intentar (después del primer intento): para
   * avisar que se espera, hasta unos 35 s. Cada intento bloquea el proceso, así que antes no se puede avisar.
   */
  readonly onWaiting?: () => void;
  /**
   * Para el asistente, que sigue dibujando mientras guarda ("Cargar más"): con la base tomada por otro proceso, cada
   * intento espera en SQLite a lo sumo `RESPONSIVE_BUSY_TIMEOUT_MS` y no 5 s. Los reintentos siguen igual, hasta
   * `WRITE_RETRY_BUDGET_MS`, con pausas que no bloquean: el proceso no queda bloqueado más que un intento corto.
   */
  readonly responsive?: boolean;
  /**
   * Un solo intento por operación: si la base sigue tomada, `locked` enseguida, sin los reintentos de hasta
   * `WRITE_RETRY_BUDGET_MS`. Para el guardado de una página de "Cargar más" cuando el anterior de esta base ya dio
   * `locked`: no vuelve a esperar 30 s por algo que se avisa igual.
   */
  readonly singleAttempt?: boolean;
  /**
   * @internal Solo tests: la espera de cada sentencia si la base está tomada, por intento, en ms (por defecto 5000).
   * El driver la hace de a vueltas cortas (`BUSY_SLICE_MS`).
   */
  readonly busyTimeoutMs?: number;
  /**
   * @internal Solo tests: el reintento con la base tomada (el presupuesto, el reloj, la pausa), para no esperar los
   * 30 s de `WRITE_RETRY_BUDGET_MS`.
   */
  readonly writeRetry?: WriteRetryOptions;
  /** @internal Solo tests: pasos que se corren después del esquema v1 (una "menor" de prueba). */
  readonly extraMigrations?: readonly SqliteMigration[];
}

const sameNumber = (number: VoucherNumber, row: Readonly<Record<string, unknown>>) =>
  row.tipo_arca === number.tipo && row.punto_venta === number.puntoVenta && row.numero === number.numero;

interface SaveContext extends MigrationContext {
  readonly schema: number;
}

function addEvent(
  connection: SqliteConnection,
  context: SaveContext,
  cae: string,
  tipo: string,
  datos: Record<string, unknown>,
): void {
  const event = { cae, datos: JSON.stringify(datos), tipo };

  // El mismo CAE con el mismo número equivocado puede llegar muchas veces (un reintento, un lote repetido): con un
  // evento alcanza. `datos` sale siempre con las claves en el mismo orden, así que se compara como texto.
  if (
    tipo === 'conflicto-numero' &&
    connection.get('SELECT id FROM eventos WHERE cae = :cae AND tipo = :tipo AND datos = :datos', event)
  ) {
    return;
  }

  connection.run(
    'INSERT INTO eventos (cae, tipo, ocurrido_el, version_arcli, datos) VALUES (:cae, :tipo, :ocurrido_el, :version_arcli, :datos)',
    { ...event, ocurrido_el: context.now, version_arcli: context.version },
  );
}

/** Completa uno guardado y deja los eventos `completado` y `diferencia` (uno de cada uno por guardado, si hubo). */
function completeSaved(
  connection: SqliteConnection,
  record: VoucherRecord,
  stored: Readonly<Record<string, unknown>>,
  context: SaveContext,
): SaveOutcome {
  const { completed, differences } = completeRecord(connection, record, stored, context);

  if (completed.length > 0) {
    addEvent(connection, context, record.cae, 'completado', { campos: completed, fuente: record.fuente });
  }

  if (differences.length === 0) {
    return { kind: 'already-saved' };
  }

  addEvent(connection, context, record.cae, 'diferencia', {
    campos: Object.fromEntries(differences.map(({ arca, column, previous }) => [column, { anterior: previous, arca }])),
  });

  return {
    differences: differences.map(({ arca, field, previous }) => ({ arca, field, previous })),
    kind: 'already-saved',
  };
}

type Row = Readonly<Record<string, unknown>>;

const findByCae = (connection: SqliteConnection, cae: string): Row | undefined =>
  connection.get(`SELECT ${RECORD_COLUMNS}, reemplazado_por FROM comprobantes WHERE cae = :cae`, { cae });

/** El CAE vigente de un número. */
function findCurrentCae(connection: SqliteConnection, number: VoucherNumber): string | undefined {
  const row = connection.get(
    'SELECT cae FROM comprobantes WHERE tipo_arca = :tipo_arca AND punto_venta = :punto_venta AND numero = :numero AND reemplazado_por IS NULL',
    { numero: number.numero, punto_venta: number.puntoVenta, tipo_arca: number.tipo },
  );

  return row === undefined ? undefined : String(row.cae);
}

/** Lo guardado, como lo mira `planImport`. */
const savedVouchers = (connection: SqliteConnection): SavedVouchers => ({
  byCae: (cae) => {
    const row = findByCae(connection, cae);

    return (
      row && {
        fecha: String(row.fecha),
        lacks: (record) => lacksFromImport(connection, row, record),
        numero: Number(row.numero),
        puntoVenta: Number(row.punto_venta),
        replaced: row.reemplazado_por !== null,
        tipo: Number(row.tipo_arca),
        totalCentavos: Number(row.total_centavos),
      }
    );
  },
  currentCae: (number) => findCurrentCae(connection, number),
});

/** Sin base no hay nada guardado. */
const NOTHING_SAVED: SavedVouchers = { byCae: () => undefined, currentCae: () => undefined };

/** Los de un archivo, adentro de un `BEGIN IMMEDIATE`: primero se decide qué va con cada uno y después se escribe. */
function importInTransaction(
  connection: SqliteConnection,
  candidates: readonly ImportCandidate[],
  repeated: ReadonlySet<string>,
  context: SaveContext,
): readonly ImportOutcome[] {
  const outcomes = planImport(candidates, repeated, savedVouchers(connection));

  candidates.forEach((record, index) => {
    if (!isImportRecord(record)) {
      return;
    }

    const { kind } = outcomes[index] ?? {};
    const stored = kind === 'completado' ? findByCae(connection, record.cae) : undefined;

    if (kind === 'nuevo') {
      insertRecord(connection, record, context);
    } else if (stored) {
      completeSaved(connection, record, stored, context);
    }
  });

  return outcomes;
}

/**
 * Las reglas de `save`, adentro de un `BEGIN IMMEDIATE`: el CAE ya guardado con el mismo número se completa sin pisar
 * (`completado`, y `diferencia` si ARCA manda otro valor); con otro número no se pisa (`conflicto-numero`); otro CAE
 * para un número guardado marca el anterior como reemplazado (`reemplazo`). Nunca INSERT OR REPLACE ni borrar filas.
 */
function saveInTransaction(connection: SqliteConnection, record: VoucherRecord, context: SaveContext): SaveOutcome {
  const byCae = findByCae(connection, record.cae);

  if (byCae) {
    if (sameNumber(record, byCae)) {
      // Un CAE reemplazado que vuelve no vuelve a valer ni se completa: se dice cuál es el vigente.
      if (byCae.reemplazado_por !== null) {
        return {
          kind: 'already-saved',
          replacedBy: findCurrentCae(connection, record) ?? String(byCae.reemplazado_por),
        };
      }

      return completeSaved(connection, record, byCae, context);
    }

    addEvent(connection, context, record.cae, 'conflicto-numero', {
      numero: record.numero,
      punto_venta: record.puntoVenta,
      tipo_arca: record.tipo,
    });

    return {
      kind: 'cae-on-other-number',
      saved: { numero: Number(byCae.numero), puntoVenta: Number(byCae.punto_venta), tipo: Number(byCae.tipo_arca) },
    };
  }

  const previousCae = findCurrentCae(connection, record);

  // Un archivo no reemplaza nada: el vigente sigue siendo el guardado.
  if (previousCae !== undefined && record.fuente === 'importado') {
    return { kind: 'already-saved', replacedBy: previousCae };
  }

  if (previousCae !== undefined) {
    connection.run(
      `UPDATE comprobantes SET reemplazado_por = :reemplazado_por, reemplazado_el = :ahora, actualizado_el = :ahora,
        version_arcli_actualizado = :version, esquema_actualizado = :esquema WHERE cae = :cae`,
      {
        ahora: context.now,
        cae: previousCae,
        esquema: context.schema,
        reemplazado_por: record.cae,
        version: context.version,
      },
    );
  }

  insertRecord(connection, record, context);

  if (previousCae === undefined) {
    return { kind: 'saved' };
  }

  addEvent(connection, context, record.cae, 'reemplazo', { cae_anterior: previousCae });

  return { kind: 'replaced', previousCae };
}

/** Lo que distingue a comprobantes.db de un CUIT y entorno: ruta, carpetas, dueño, pasos del esquema y copias. */
export function vouchersDatabaseSpec(
  options: Pick<
    SqliteVoucherRecordStoreOptions,
    'busyTimeoutMs' | 'cuit' | 'dataDirectory' | 'environment' | 'responsive'
  >,
  migrations: readonly SqliteMigration[] = VOUCHERS_MIGRATIONS,
): DatabaseSpec {
  const files = resolveLocalDataFiles(options.dataDirectory, options.cuit, options.environment);
  const cuitFolder = dirname(files.folder);

  return {
    afterTablesRestored: markIncompleteAfterLostTables,
    backups: { folder: files.backups, prefix: 'comprobantes' },
    lock: join(options.dataDirectory, 'datos', `.turno-${basename(cuitFolder)}-${options.environment}-comprobantes.db`),
    busyTimeoutMs: options.busyTimeoutMs ?? (options.responsive ? RESPONSIVE_BUSY_TIMEOUT_MS : DEFAULT_BUSY_TIMEOUT_MS),
    eventLog: true,
    file: files.vouchers,
    folders: [join(options.dataDirectory, 'datos'), cuitFolder, files.folder],
    identity: { base: 'comprobantes', emisor_cuit: basename(cuitFolder), entorno: options.environment },
    migrations,
  };
}

/** Cuántos números se piden por sentencia en `findByNumbers` (muy por debajo del límite de parámetros de SQLite). */
const NUMBERS_PER_QUERY = 500;

/** Cómo se abre comprobantes.db de esas opciones: la ruta y los pasos, lo que se anota al escribir y el reintento. */
function vouchersAccess(options: SqliteVoucherRecordStoreOptions) {
  const migrations = [...VOUCHERS_MIGRATIONS, ...(options.extraMigrations ?? [])];
  const spec = () => vouchersDatabaseSpec(options, migrations);

  const context = (): SaveContext => ({
    now: options.clock.now().toISOString(),
    schema: latestVersion(migrations),
    version: options.version,
  });

  const retry: WriteRetryOptions = {
    ...options.writeRetry,
    onRetry: options.onWaiting ?? options.writeRetry?.onRetry,
    ...(options.singleAttempt ? { budgetMs: 0 } : {}),
  };

  const read = <T>(query: (connection: SqliteConnection) => T): Promise<T | undefined> =>
    readExistingDatabase(spec(), context, query, retry);

  return { context, read, retry, spec };
}

/**
 * El guardado con ese CAE, también uno reemplazado (es historial), leído como las lecturas del adaptador. No es del
 * puerto: producción busca por número.
 *
 * @internal Lo usan los tests de src/services/data, para mirar qué quedó guardado (no está en el index).
 */
export async function findVoucherRecordByCae(
  options: SqliteVoucherRecordStoreOptions,
  cae: string,
): Promise<StoredVoucherRecord | undefined> {
  return vouchersAccess(options).read((connection) => {
    const row = connection.get(`SELECT ${RECORD_COLUMNS} FROM comprobantes WHERE cae = :cae`, { cae });

    return row === undefined ? undefined : decodeRecord(connection, row);
  });
}

/**
 * Los comprobantes de un CUIT y entorno en SQLite. No abre nada al armarse: cada operación abre, hace lo suyo y
 * cierra, y la base se crea en la primera escritura (`save`, `saveAll`, `recordLastNumber`). Leer sin base no crea
 * nada. Cada operación entera se reintenta si la base está tomada por otro proceso (abrir también puede escribir:
 * migrar). Solo las escrituras apartan y reponen una base dañada (damaged.ts); leer una dañada da `damaged` sin tocarla.
 */
export function openSqliteVoucherRecordStore(
  options: SqliteVoucherRecordStoreOptions,
): VoucherImportStore & VoucherRecordStore {
  const { context, read, retry, spec } = vouchersAccess(options);

  /**
   * Una escritura en un `BEGIN IMMEDIATE`, creando la base o reponiendo una dañada si hace falta, con la copia diaria
   * después del COMMIT. Devuelve también lo que pasó además (`recovered`, `backupFailed`).
   */
  async function write<T>(
    work: (connection: SqliteConnection, saveContext: SaveContext) => T,
  ): Promise<{ readonly effects: SaveSideEffects; readonly result: T }> {
    const databaseSpec = spec();
    const driver = await loadSqliteDriver();
    // Si se repuso la base y después la escritura se reintenta (tomada, también al abrir la repuesta), el reintento
    // ya la encuentra sana: el dato de la recuperación es del primero, anotado apenas se repuso.
    let recovered: LocalDataRecovery | undefined;
    // Lo mismo con las tablas repuestas: un reintento ya las encuentra.
    let restoredTables: readonly string[] | undefined;

    return withWriteRetry(async () => {
      const saveContext = context();
      const { connection } = await openRecoveringDatabase(
        driver,
        databaseSpec,
        saveContext,
        (now) => {
          recovered ??= now;
        },
        (tables) => {
          restoredTables = [...new Set([...(restoredTables ?? []), ...tables])];
        },
      );

      try {
        const result = inImmediateTransaction(connection, () => work(connection, saveContext));
        const backup = options.backups?.enabled ? dailyBackup(connection, databaseSpec, new Date(saveContext.now)) : {};

        const effects: SaveSideEffects = {
          ...(recovered === undefined ? {} : { recovered }),
          ...(restoredTables === undefined ? {} : { restoredTables }),
          ...backup,
        };

        return { effects, result };
      } catch (error) {
        throw toLocalDataError(error);
      } finally {
        connection.close();
      }
    }, retry);
  }

  return {
    async findByNumber(number) {
      return read((connection) => {
        const row = connection.get(
          `SELECT ${RECORD_COLUMNS} FROM comprobantes
          WHERE tipo_arca = :tipo_arca AND punto_venta = :punto_venta AND numero = :numero AND reemplazado_por IS NULL`,
          { numero: number.numero, punto_venta: number.puntoVenta, tipo_arca: number.tipo },
        );

        return row === undefined ? undefined : decodeRecord(connection, row);
      });
    },

    async findByNumbers(tipo, puntoVenta, numeros) {
      const unique = [...new Set(numeros)];

      if (unique.length === 0) {
        return [];
      }

      const found = await read((connection) => {
        const chunks = Array.from({ length: Math.ceil(unique.length / NUMBERS_PER_QUERY) }, (_, index) =>
          unique.slice(index * NUMBERS_PER_QUERY, (index + 1) * NUMBERS_PER_QUERY),
        );

        return chunks.flatMap((chunk) => {
          const parameters = Object.fromEntries(chunk.map((numero, index) => [`n${index}`, numero]));

          return connection
            .all(
              `SELECT ${RECORD_COLUMNS} FROM comprobantes
              WHERE tipo_arca = :tipo_arca AND punto_venta = :punto_venta AND reemplazado_por IS NULL
              AND numero IN (${Object.keys(parameters)
                .map((name) => `:${name}`)
                .join(', ')})`,
              { ...parameters, punto_venta: puntoVenta, tipo_arca: tipo },
            )
            .map((row) => decodeRecord(connection, row));
        });
      });

      return found ?? [];
    },

    async findByReceiver(numeroDocumento, limit, clienteId) {
      const document = numeroDocumento !== undefined && /^\d+$/.test(numeroDocumento) ? numeroDocumento : null;
      const client = clienteId?.trim() ? clienteId.trim().toLowerCase() : null;

      if ((document === null && client === null) || !Number.isInteger(limit) || limit < 1) {
        return [];
      }

      // Un NULL no es igual a nada: sin documento (o sin cliente) esa mitad no encuentra ninguno.
      const found = await read((connection) =>
        connection
          .all(
            `SELECT ${RECORD_COLUMNS} FROM comprobantes
            WHERE (receptor_numero_documento = :numero_documento OR cliente_id = :cliente_id)
            AND reemplazado_por IS NULL
            ORDER BY fecha DESC, numero DESC, punto_venta DESC, tipo_arca DESC
            LIMIT :limite`,
            { cliente_id: client, limite: limit, numero_documento: document },
          )
          .map((row) => decodeRecord(connection, row)),
      );

      return found ?? [];
    },

    async listReceivers() {
      return (await read(readReceivers)) ?? [];
    },

    async readPeriod(desde, hasta) {
      validatePeriod(desde, hasta);

      return (
        (await read((connection) => readPeriod(connection, desde, hasta))) ?? {
          boundaries: [],
          lastNumbers: [],
          records: [],
        }
      );
    },

    async linkClient(cae, clienteId) {
      const client = validateClientLink(cae, clienteId);

      // Sin base, o sin ese CAE, no hay nada que vincular: no se crea la base para eso.
      const stored = await read((connection) =>
        connection.get('SELECT cae FROM comprobantes WHERE cae = :cae', { cae }),
      );

      if (stored === undefined) {
        return { linked: false };
      }

      const { effects, result } = await write((connection, saveContext) => {
        const changed = connection.run(
          `UPDATE comprobantes SET cliente_id = :cliente_id, actualizado_el = :ahora,
            version_arcli_actualizado = :version, esquema_actualizado = :esquema
          WHERE cae = :cae AND cliente_id IS NULL`,
          {
            ahora: saveContext.now,
            cae,
            cliente_id: client,
            esquema: saveContext.schema,
            version: saveContext.version,
          },
        );
        const linked = Number(changed.changes) > 0;

        if (linked) {
          // Como `completeSaved`: qué se completó y de dónde vino. El vínculo lo pone ARCLI después de emitir.
          addEvent(connection, saveContext, cae, 'completado', { campos: ['cliente_id'], fuente: 'emitido' });
        }

        return linked;
      });

      return { ...effects, linked: result };
    },

    async correctArcliData(cae, correction) {
      validateArcliCorrection(cae, correction);

      // Como `linkClient`: sin base, sin ese CAE o sin nada distinto, no se escribe (ni se crea la base).
      const before = await read((connection) => readCorrectable(connection, cae));

      if (before === undefined || Object.keys(correctionChanges(before, correction).updates).length === 0) {
        return { corrected: false };
      }

      const { effects, result } = await write((connection, saveContext) => {
        // Otra vez adentro de la transacción: entre la lectura y acá pudo escribir otro proceso.
        const row = readCorrectable(connection, cae);
        const { changes, updates } =
          row === undefined ? { changes: {}, updates: {} } : correctionChanges(row, correction);
        const columns = Object.keys(updates);

        if (columns.length === 0) {
          return false;
        }

        const corrections = columns.map((column) => `${column} = :${column}`).join(', ');

        connection.run(
          `UPDATE comprobantes SET ${corrections}, actualizado_el = :ahora,
            version_arcli_actualizado = :version, esquema_actualizado = :esquema
          WHERE cae = :cae`,
          { ...updates, ahora: saveContext.now, cae, esquema: saveContext.schema, version: saveContext.version },
        );
        addEvent(connection, saveContext, cae, 'corregido', { campos: changes });

        return true;
      });

      return { ...effects, corrected: result };
    },

    async recordLastNumber(tipo, puntoVenta, numero) {
      validateLastNumber(tipo, puntoVenta, numero);

      const { effects } = await write((connection, saveContext) =>
        connection.run(
          `INSERT INTO ultimos_numeros (tipo_arca, punto_venta, numero, consultado_el)
          VALUES (:tipo_arca, :punto_venta, :numero, :consultado_el)
          ON CONFLICT (tipo_arca, punto_venta) DO UPDATE SET numero = excluded.numero, consultado_el = excluded.consultado_el`,
          { consultado_el: saveContext.now, numero, punto_venta: puntoVenta, tipo_arca: tipo },
        ),
      );

      return effects;
    },

    async save(record) {
      validateRecord(record);

      const { effects, result } = await write((connection, saveContext) =>
        saveInTransaction(connection, record, saveContext),
      );

      return { ...result, ...effects };
    },

    async saveAll(records) {
      records.forEach(validateRecord);

      if (records.length === 0) {
        return [];
      }

      const { effects, result } = await write((connection, saveContext) =>
        records.map((record) => saveInTransaction(connection, record, saveContext)),
      );

      // Lo que pasó además es de toda la escritura: va en cada resultado.
      return result.map((outcome) => ({ ...outcome, ...effects }));
    },

    async previewImport(candidates, repeated) {
      candidates.filter(isImportRecord).forEach(validateRecord);

      return (
        (await read((connection) => planImport(candidates, repeated, savedVouchers(connection)))) ??
        planImport(candidates, repeated, NOTHING_SAVED)
      );
    },

    async importAll(candidates, repeated) {
      candidates.filter(isImportRecord).forEach(validateRecord);

      const { effects, result } = await write((connection, saveContext) =>
        importInTransaction(connection, candidates, repeated, saveContext),
      );

      return { ...effects, outcomes: result };
    },

    async hasAnyCae(caes) {
      return (await read((connection) => caes.some((cae) => findByCae(connection, cae) !== undefined))) ?? false;
    },
  };
}
