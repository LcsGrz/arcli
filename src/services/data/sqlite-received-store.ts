import { basename, dirname, join } from 'node:path';
import { z } from 'zod';

import type { Clock } from '../../lib/time/clock';
import { DEFAULT_BUSY_TIMEOUT_MS } from '../../lib/time/times';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { resolveLocalDataFiles } from '../../modules/local-data/local-data-files';
import { planReceivedImport } from '../../modules/vouchers/received-import.plan';
import type { ReceivedVoucher, ReceivedVoucherStore } from '../../modules/vouchers/received-store';
import type { ImportOutcome } from '../../modules/vouchers/voucher-import.plan';

import { parseAtBoundary } from './boundary-validation';
import type { DatabaseSpec } from './database-file';
import type { MigrationContext } from './migrations';
import { RECEIVED_MIGRATIONS } from './received-schema';
import type { SqliteConnection } from './sqlite-driver';
import { readExistingDatabase } from './store-operations';
import { writeRecoveringDatabase } from './store-write';
import { type ColumnKind, compact, decode, type Stored } from './voucher-record-rows';
import { recordSchema, validatePeriod } from './voucher-record-validation';

interface ReceivedDatabaseOptions {
  readonly busyTimeoutMs?: number;
  readonly cuit: string;
  readonly dataDirectory: string;
  readonly environment: ArcliEnvironment;
}

export interface SqliteReceivedStoreOptions extends ReceivedDatabaseOptions {
  readonly backups?: { readonly enabled: boolean };
  readonly clock: Clock;
  /** La base está tomada por otro proceso y se la va a volver a intentar. */
  readonly onWaiting?: () => void;
  readonly version: string;
}

/** Lo que distingue a `datos/<CUIT>/<entorno>/recibidos.db`: aparte de comprobantes.db, para que nunca se mezclen. */
export function receivedDatabaseSpec(options: ReceivedDatabaseOptions): DatabaseSpec {
  const files = resolveLocalDataFiles(options.dataDirectory, options.cuit, options.environment);
  const cuitFolder = dirname(files.folder);
  const cuit = basename(cuitFolder);

  return {
    backups: { folder: files.backups, prefix: 'recibidos' },
    busyTimeoutMs: options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS,
    eventLog: false,
    file: files.received,
    folders: [join(options.dataDirectory, 'datos'), cuitFolder, files.folder],
    identity: { base: 'recibidos', emisor_cuit: cuit, entorno: options.environment },
    lock: join(options.dataDirectory, 'datos', `.turno-${cuit}-${options.environment}-recibidos.db`),
    migrations: RECEIVED_MIGRATIONS,
  };
}

type Column = readonly [column: string, kind: ColumnKind];

/** La clave: cuál es. */
const KEY = {
  emisorNumeroDocumento: ['emisor_numero_documento', 'text'],
  emisorTipoDocumento: ['emisor_tipo_documento', 'int'],
  numero: ['numero', 'int'],
  puntoVenta: ['punto_venta', 'int'],
  tipo: ['tipo_arca', 'int'],
} as const satisfies Partial<Record<keyof ReceivedVoucher, Column>>;

/** Lo que no está siempre, y se completa. */
const OPTIONAL = {
  alicuotasIva: ['alicuotas_iva', 'json'],
  cotizacion: ['cotizacion', 'text'],
  emisorNombre: ['emisor_nombre', 'text'],
  exentoCentavos: ['exento_centavos', 'int'],
  ivaCentavos: ['iva_centavos', 'int'],
  monedaOriginal: ['moneda_original', 'text'],
  netoCentavos: ['neto_centavos', 'int'],
  noGravadoCentavos: ['no_gravado_centavos', 'int'],
  tributosCentavos: ['tributos_centavos', 'int'],
} as const satisfies Partial<Record<keyof ReceivedVoucher, Column>>;

const COLUMNS: Readonly<Record<keyof ReceivedVoucher, Column>> = {
  ...KEY,
  ...OPTIONAL,
  cae: ['cae', 'text'],
  fecha: ['fecha', 'text'],
  totalCentavos: ['total_centavos', 'int'],
};

const FIELDS = Object.entries(COLUMNS) as ReadonlyArray<[keyof ReceivedVoucher, Column]>;
const OPTIONAL_COLUMNS = Object.values(OPTIONAL).map(([column]) => column);
const SELECT = `SELECT ${FIELDS.map(([, [column]]) => column).join(', ')} FROM recibidos`;
const SAME = Object.values(KEY)
  .map(([column]) => `${column} = :${column}`)
  .join(' AND ');
const WRITTEN = [
  ...FIELDS.map(([, [column]]) => column),
  'guardado_el',
  'actualizado_el',
  'version_arcli_guardado',
  'version_arcli_actualizado',
];

const PLACEHOLDERS = WRITTEN.map((column) => `:${column}`).join(', ');
const FILL_EMPTY = OPTIONAL_COLUMNS.map((column) => `${column} = COALESCE(${column}, :${column})`).join(', ');
const PERIOD_ORDER = ['fecha', 'emisor_numero_documento', 'tipo_arca', 'punto_venta', 'numero'].join(', ');

type Row = Readonly<Record<string, unknown>>;

const parametersOf = (voucher: ReceivedVoucher): Record<string, Stored> =>
  Object.fromEntries(
    FIELDS.map(([field, [column, kind]]) => {
      const value = voucher[field];

      return [column, value === undefined ? null : kind === 'json' ? JSON.stringify(value) : (value as Stored)];
    }),
  );

const keyParameters = (voucher: ReceivedVoucher): Record<string, Stored> => ({
  emisor_numero_documento: voucher.emisorNumeroDocumento,
  emisor_tipo_documento: voucher.emisorTipoDocumento,
  numero: voucher.numero,
  punto_venta: voucher.puntoVenta,
  tipo_arca: voucher.tipo,
});

const decodeRow = (row: Row) =>
  compact(FIELDS.map(([field, [column, kind]]) => [field, decode(row, column, kind)])) as unknown as ReceivedVoucher;

/** Los mismos límites que comprobantes.db, y el emisor obligatorio: es parte de la clave. */
const receivedSchema = recordSchema
  .pick({
    alicuotasIva: true,
    cae: true,
    cotizacion: true,
    exentoCentavos: true,
    fecha: true,
    ivaCentavos: true,
    netoCentavos: true,
    noGravadoCentavos: true,
    numero: true,
    puntoVenta: true,
    tipo: true,
    totalCentavos: true,
    tributosCentavos: true,
  })
  .extend({
    emisorNombre: z.string().min(1).optional(),
    emisorNumeroDocumento: z.string().regex(/^\d+$/),
    emisorTipoDocumento: z.number().int(),
    monedaOriginal: z.string().min(1).optional(),
  });

function planWith(connection: SqliteConnection, vouchers: readonly ReceivedVoucher[]): readonly ImportOutcome[] {
  return planReceivedImport(vouchers, (voucher) => {
    const row = connection.get(`${SELECT} WHERE ${SAME}`, keyParameters(voucher));

    return (
      row && {
        fecha: String(row.fecha),
        lacks: (other) => {
          const written = parametersOf(other);

          return OPTIONAL_COLUMNS.some((column) => row[column] === null && written[column] !== null);
        },
        totalCentavos: Number(row.total_centavos),
      }
    );
  });
}

function insert(connection: SqliteConnection, voucher: ReceivedVoucher, { now, version }: MigrationContext): void {
  connection.run(`INSERT INTO recibidos (${WRITTEN.join(', ')}) VALUES (${PLACEHOLDERS})`, {
    ...parametersOf(voucher),
    actualizado_el: now,
    guardado_el: now,
    version_arcli_actualizado: version,
    version_arcli_guardado: version,
  });
}

/** Llena lo que estaba en NULL; lo que ya estaba no cambia. */
function complete(connection: SqliteConnection, voucher: ReceivedVoucher, { now, version }: MigrationContext): void {
  const written = parametersOf(voucher);

  connection.run(
    `UPDATE recibidos SET ${FILL_EMPTY}, actualizado_el = :ahora, version_arcli_actualizado = :version WHERE ${SAME}`,
    {
      ...keyParameters(voucher),
      ...Object.fromEntries(OPTIONAL_COLUMNS.map((column) => [column, written[column] ?? null])),
      ahora: now,
      version,
    },
  );
}

/**
 * Los comprobantes recibidos en SQLite. Como los otros stores: cada operación abre, hace lo suyo y cierra; leer no crea
 * la base ni toca una dañada, y al escribir una dañada se aparta y se repone desde su copia.
 */
export function openSqliteReceivedStore(options: SqliteReceivedStoreOptions): ReceivedVoucherStore {
  const context = (): MigrationContext => ({ now: options.clock.now().toISOString(), version: options.version });
  const retry = { onRetry: options.onWaiting };
  const read = <T>(query: (connection: SqliteConnection) => T): Promise<T | undefined> =>
    readExistingDatabase(receivedDatabaseSpec(options), context, query, retry);
  const validate = (vouchers: readonly ReceivedVoucher[]) =>
    vouchers.forEach((voucher) => parseAtBoundary(receivedSchema, voucher, 'El comprobante recibido a guardar'));

  return {
    async importAll(vouchers) {
      validate(vouchers);

      const { effects, result } = await writeRecoveringDatabase(
        { backups: options.backups, context, retry, spec: receivedDatabaseSpec(options) },
        (connection, saveContext) => {
          const outcomes = planWith(connection, vouchers);

          vouchers.forEach((voucher, index) => {
            const kind = outcomes[index]?.kind;

            if (kind === 'nuevo') {
              insert(connection, voucher, saveContext);
            } else if (kind === 'completado') {
              complete(connection, voucher, saveContext);
            }
          });

          return outcomes;
        },
      );

      return { ...effects, outcomes: result };
    },

    async previewImport(vouchers) {
      validate(vouchers);

      return (
        (await read((connection) => planWith(connection, vouchers))) ?? planReceivedImport(vouchers, () => undefined)
      );
    },

    async readPeriod(desde, hasta) {
      validatePeriod(desde, hasta);

      return (
        (await read((connection) => {
          const last = connection.get('SELECT max(fecha) AS fecha FROM recibidos')?.fecha;

          return {
            ...(last ? { lastDate: String(last) } : {}),
            records: connection
              .all(`${SELECT} WHERE fecha BETWEEN :desde AND :hasta ORDER BY ${PERIOD_ORDER}`, { desde, hasta })
              .map(decodeRow),
          };
        })) ?? { records: [] }
      );
    },
  };
}
