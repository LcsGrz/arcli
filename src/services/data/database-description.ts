import { statSync } from 'node:fs';

import type { ClientBackupsOptions, VoucherBackupsOptions } from './backups';
import { clientsDatabaseSpec } from './clients-database';
import type { DatabaseSpec } from './database-file';
import { latestVersion } from './migrations';
import { listSetAsideFiles } from './set-aside';
import type { SqliteConnection } from './sqlite-driver';
import { vouchersDatabaseSpec } from './sqlite-voucher-record-store';
import { readExistingDatabase } from './store-operations';

/**
 * Lo que DATOS-1 muestra de cada base local: si existe, cuánto pesa, cuántos registros tiene, las apartadas y cuántos
 * se guardaron o cambiaron después de una fecha (lo que queda solo en la apartada al restaurar una copia de ese
 * momento). Las dos bases se describen igual (`describeDatabase`): cambian su `DatabaseSpec` y las consultas.
 */

/**
 * Lo que DATOS-1 muestra de comprobantes.db de un CUIT y entorno.
 *
 * @internal Lo conecta DATOS-1 (comandos `datos` y asistente).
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
  /** Las bases apartadas (`comprobantes.danada-…` y `comprobantes.reemplazada-…`), con su ruta, de la más vieja a la más nueva. Nunca se borran. */
  readonly setAside: readonly string[];
}

/** @internal Lo conecta DATOS-1 (comandos `datos` y asistente). */
export interface DescribeVoucherDatabaseOptions extends VoucherBackupsOptions {
  /** Un momento ISO UTC, para contar lo guardado después (`savedSince`). */
  readonly since?: string;
}

/**
 * Lo que DATOS-1 muestra de clientes.db de un CUIT (una para los dos entornos).
 *
 * @internal Lo conecta DATOS-1 (comandos `datos` y asistente).
 */
export interface ClientDatabaseDescription {
  readonly exists: boolean;
  /** El tamaño del archivo, en bytes; sin base, no está. */
  readonly sizeBytes?: number;
  /** Los clientes sin eliminar. */
  readonly clients: number;
  /**
   * Los creados, cambiados o eliminados (`actualizado_el`) después de `since`: lo que queda solo en la apartada al
   * restaurar una copia de ese momento. Sin `since`, no está.
   */
  readonly savedSince?: number;
  /** Las apartadas (`clientes.danada-…` y `clientes.reemplazada-…`), con su ruta, de la más vieja a la más nueva. */
  readonly setAside: readonly string[];
}

/** @internal Lo conecta DATOS-1 (comandos `datos` y asistente). */
export interface DescribeClientDatabaseOptions extends ClientBackupsOptions {
  /** Un momento ISO UTC, para contar lo cambiado después (`savedSince`). */
  readonly since?: string;
}

/**
 * Cómo está comprobantes.db (diseño de LIBRO-1, 3.1). Mirar no crea nada ni aparta una dañada: leer una dañada da
 * `damaged`, como `findByCae`. Si la base está tomada, se reintenta como toda lectura.
 *
 * @internal Lo conecta DATOS-1 (comandos `datos` y asistente).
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
 *
 * @internal Lo conecta DATOS-1 (comandos `datos` y asistente).
 */
export async function describeClientDatabase(
  options: DescribeClientDatabaseOptions,
): Promise<ClientDatabaseDescription> {
  const { records, ...rest } = await describeDatabase(clientsDatabaseSpec(options), options, {
    records: 'SELECT count(*) AS cantidad FROM clientes WHERE borrado_el IS NULL',
    // Eliminar también cambia `actualizado_el`: un cliente eliminado después de la copia volvería al restaurarla.
    since: 'SELECT count(*) AS cantidad FROM clientes WHERE actualizado_el > :since',
  });

  return { ...rest, clients: records };
}

interface DatabaseDescription {
  readonly exists: boolean;
  readonly sizeBytes?: number;
  readonly records: number;
  readonly savedSince?: number;
  readonly setAside: readonly string[];
}

/** Las dos consultas de conteo de una base: los registros vigentes y los guardados después de `:since`. */
interface DescriptionQueries {
  readonly records: string;
  readonly since: string;
}

async function describeDatabase(
  spec: DatabaseSpec,
  options: Pick<DescribeClientDatabaseOptions, 'clock' | 'since' | 'version'>,
  queries: DescriptionQueries,
): Promise<DatabaseDescription> {
  const count = (connection: SqliteConnection, sql: string, parameters?: Record<string, string>) =>
    Number(connection.get(sql, parameters)?.cantidad ?? 0);
  const context = () => ({
    now: options.clock.now().toISOString(),
    schema: latestVersion(spec.migrations),
    version: options.version,
  });
  const counts = await readExistingDatabase(spec, context, (connection) => ({
    records: count(connection, queries.records),
    savedSince: options.since === undefined ? undefined : count(connection, queries.since, { since: options.since }),
    sizeBytes: statSync(spec.file).size,
  }));
  const setAside = listSetAsideFiles(spec.file).map(({ path }) => path);

  if (counts === undefined) {
    return { exists: false, records: 0, setAside, ...(options.since === undefined ? {} : { savedSince: 0 }) };
  }

  return {
    exists: true,
    records: counts.records,
    setAside,
    sizeBytes: counts.sizeBytes,
    ...(counts.savedSince === undefined ? {} : { savedSince: counts.savedSince }),
  };
}
