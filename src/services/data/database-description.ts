import { statSync } from 'node:fs';

import { LocalDataError, type LocalDataErrorReason } from '../../modules/local-data/local-data-error';

import type { ClientBackupsOptions, VoucherBackupsOptions } from './backups';
import { clientsDatabaseSpec } from './clients-database';
import { type DatabaseSpec, toLocalDataError } from './database-file';
import { latestVersion } from './migrations';
import { pendingDatabaseSpec } from './pending-database';
import { listSetAsideFiles } from './set-aside';
import type { SqliteConnection } from './sqlite-driver';
import { receivedDatabaseSpec } from './sqlite-received-store';
import { vouchersDatabaseSpec } from './sqlite-voucher-record-store';
import { readExistingDatabase } from './store-operations';

/**
 * Lo que DATOS-1 muestra de cada base local: si existe, cuánto pesa, cuántos registros tiene, las apartadas y cuántos
 * se guardaron o cambiaron después de una fecha (lo que queda solo en la apartada al restaurar una copia de ese
 * momento). Las dos bases se describen igual (`describeDatabase`): cambian su `DatabaseSpec` y las consultas.
 */

/**
 * Lo que DATOS-1 muestra de comprobantes.db de un CUIT y entorno.
 */
export interface VoucherDatabaseDescription {
  readonly exists: boolean;
  /** El tamaño del archivo, en bytes; sin base, no está. */
  readonly sizeBytes?: number;
  /** Los comprobantes vigentes (sin los reemplazados). */
  readonly vouchers: number;
  /**
   * Los guardados (`guardado_el`) después de `since`, también los reemplazados: lo que queda solo en la apartada al
   * restaurar una copia de ese momento. Sin `since`, no está.
   */
  readonly savedSince?: number;
  /**
   * Por qué no se pudo leer (dañada, de otra base, de un ARCLI más nuevo, sin permiso, tomada más que la espera). Con
   * un problema, `vouchers` es 0 (no se sabe) y no hay `savedSince`; `exists` y `sizeBytes` salen del archivo.
   */
  readonly problem?: LocalDataErrorReason;
  /**
   * Las bases apartadas (`comprobantes.danada-…` y `comprobantes.reemplazada-…`), con su ruta, de la más vieja a la
   * más nueva. Nunca se borran.
   */
  readonly setAside: readonly string[];
}

export interface DescribeVoucherDatabaseOptions extends VoucherBackupsOptions {
  /** Un momento ISO UTC, para contar lo guardado después (`savedSince`). */
  readonly since?: string;
  /**
   * La base está tomada y se va a volver a intentar (hasta unos 30 s, como toda lectura): para avisar que se espera.
   * Llega después del primer intento, que puede bloquear hasta 5 s. Un error suyo se ignora.
   */
  readonly onWaiting?: () => void;
}

/**
 * Lo que DATOS-1 muestra de clientes.db de un CUIT (una para los dos entornos).
 */
export interface ClientDatabaseDescription {
  readonly exists: boolean;
  /** El tamaño del archivo, en bytes; sin base, no está. */
  readonly sizeBytes?: number;
  /** Los clientes sin eliminar. */
  readonly clients: number;
  /** Los ítems sin eliminar; no están si la base no se pudo leer. */
  readonly items?: number;
  /**
   * Los clientes e ítems creados, cambiados o eliminados (`actualizado_el`) después de `since`: lo que queda solo en la
   * apartada al restaurar una copia de ese momento. Sin `since`, no está.
   */
  readonly savedSince?: number;
  /** Como en `VoucherDatabaseDescription`: con un problema, `clients` es 0 (no se sabe). */
  readonly problem?: LocalDataErrorReason;
  /** Las apartadas (`clientes.danada-…` y `clientes.reemplazada-…`), con su ruta, de la más vieja a la más nueva. */
  readonly setAside: readonly string[];
}

export interface DescribeClientDatabaseOptions extends ClientBackupsOptions {
  /** Un momento ISO UTC, para contar lo cambiado después (`savedSince`). */
  readonly since?: string;
  /**
   * La base está tomada y se va a volver a intentar (hasta unos 30 s, como toda lectura): para avisar que se espera.
   * Llega después del primer intento, que puede bloquear hasta 5 s. Un error suyo se ignora.
   */
  readonly onWaiting?: () => void;
}

/**
 * Cómo está comprobantes.db (diseño de LIBRO-1, 3.1). Sin base no crea nada, y no aparta una dañada; una que existe se
 * abre como cualquier lectura: si es de un ARCLI más viejo se migra, con su copia de antes de migrar. Una que no se
 * puede leer (`LocalDataError`: dañada, de otra base, sin permiso, tomada después de reintentar como toda lectura) no
 * corta: vuelve con `problem` y lo que se sabe sin abrirla (DATOS-1, decidido el 2/12). Otro error (un bug) sale como
 * vino.
 */
export async function describeVoucherDatabase(
  options: DescribeVoucherDatabaseOptions,
): Promise<VoucherDatabaseDescription> {
  const { records, ...rest } = await describeDatabase(vouchersDatabaseSpec(options), options, {
    records: 'SELECT count(*) AS cantidad FROM comprobantes WHERE reemplazado_por IS NULL',
    since: 'SELECT count(*) AS cantidad FROM comprobantes WHERE guardado_el > :since',
  });

  return { ...rest, vouchers: records };
}

/**
 * Cómo está clientes.db, con las mismas reglas que `describeVoucherDatabase`.
 */
export async function describeClientDatabase(
  options: DescribeClientDatabaseOptions,
): Promise<ClientDatabaseDescription> {
  const { records, ...rest } = await describeDatabase(clientsDatabaseSpec(options), options, {
    items: 'SELECT count(*) AS cantidad FROM items WHERE borrado_el IS NULL',
    records: 'SELECT count(*) AS cantidad FROM clientes WHERE borrado_el IS NULL',
    // Eliminar también cambia `actualizado_el`: un cliente eliminado después de la copia volvería al restaurarla.
    since: `SELECT (SELECT count(*) FROM clientes WHERE actualizado_el > :since)
      + (SELECT count(*) FROM items WHERE actualizado_el > :since) AS cantidad`,
  });

  return { ...rest, clients: records };
}

/**
 * Cómo está pendientes.db, con las mismas reglas. `pendings` son los que falta resolver, también uno que se está enviando.
 */
export async function describePendingDatabase(
  options: Omit<DescribeVoucherDatabaseOptions, 'since'>,
): Promise<{ readonly pendings: number } & Omit<DatabaseDescription, 'records' | 'savedSince'>> {
  const { records, ...rest } = await describeDatabase(pendingDatabaseSpec(options), options, {
    records: "SELECT count(*) AS cantidad FROM pendientes WHERE estado NOT IN ('emitido', 'descartado')",
  });

  return { ...rest, pendings: records };
}

/** Cómo está recibidos.db, con las mismas reglas. */
export function describeReceivedDatabase(options: DescribeVoucherDatabaseOptions): Promise<DatabaseDescription> {
  return describeDatabase(receivedDatabaseSpec(options), options, {
    records: 'SELECT count(*) AS cantidad FROM recibidos',
    since: 'SELECT count(*) AS cantidad FROM recibidos WHERE guardado_el > :since',
  });
}

interface DatabaseDescription {
  readonly exists: boolean;
  readonly sizeBytes?: number;
  readonly problem?: LocalDataErrorReason;
  readonly records: number;
  readonly items?: number;
  readonly savedSince?: number;
  readonly setAside: readonly string[];
}

/** Las consultas de conteo de una base: los registros vigentes y, si se puede pedir, los guardados después de `:since`. */
interface DescriptionQueries {
  /** Los ítems guardados, en la base de clientes. */
  readonly items?: string;
  readonly records: string;
  readonly since?: string;
}

async function describeDatabase(
  spec: DatabaseSpec,
  options: Pick<DescribeClientDatabaseOptions, 'clock' | 'onWaiting' | 'since' | 'version'>,
  queries: DescriptionQueries,
): Promise<DatabaseDescription> {
  const count = (connection: SqliteConnection, sql: string, parameters?: Record<string, string>) =>
    Number(connection.get(sql, parameters)?.cantidad ?? 0);
  const context = () => ({
    now: options.clock.now().toISOString(),
    schema: latestVersion(spec.migrations),
    version: options.version,
  });
  const setAside = listSetAsideFiles(spec.file).map(({ path }) => path);
  let counts: Pick<DatabaseDescription, 'items' | 'records' | 'savedSince' | 'sizeBytes'> | undefined;

  try {
    counts = await readExistingDatabase(
      spec,
      context,
      (connection) => ({
        items: queries.items === undefined ? undefined : count(connection, queries.items),
        records: count(connection, queries.records),
        savedSince:
          options.since === undefined || queries.since === undefined
            ? undefined
            : count(connection, queries.since, { since: options.since }),
        sizeBytes: statSync(spec.file).size,
      }),
      { onRetry: options.onWaiting },
    );
  } catch (error) {
    const mapped = toLocalDataError(error);

    if (!(mapped instanceof LocalDataError)) {
      throw error;
    }

    return { ...fileFacts(spec.file), problem: mapped.reason, records: 0, setAside };
  }

  if (counts === undefined) {
    return { exists: false, records: 0, setAside, ...(options.since === undefined ? {} : { savedSince: 0 }) };
  }

  return {
    exists: true,
    records: counts.records,
    setAside,
    sizeBytes: counts.sizeBytes,
    ...(counts.items === undefined ? {} : { items: counts.items }),
    ...(counts.savedSince === undefined ? {} : { savedSince: counts.savedSince }),
  };
}

/** Lo que se sabe de una base sin abrirla: si hay algo en su lugar y, si es un archivo, cuánto pesa. */
function fileFacts(file: string): { readonly exists: boolean; readonly sizeBytes?: number } {
  try {
    const stats = statSync(file);

    return stats.isFile() ? { exists: true, sizeBytes: stats.size } : { exists: true };
  } catch (error) {
    return { exists: (error as NodeJS.ErrnoException).code !== 'ENOENT' };
  }
}
