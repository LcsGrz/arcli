import { statSync } from 'node:fs';

import type { VoucherBackupsOptions } from './backups';
import { latestVersion } from './migrations';
import { listSetAsideFiles } from './set-aside';
import { vouchersDatabaseSpec } from './sqlite-voucher-record-store';
import { readExistingDatabase } from './store-operations';
import { VOUCHERS_MIGRATIONS } from './vouchers-schema';

/**
 * Lo que DATOS-1 muestra de comprobantes.db de un CUIT y entorno.
 *
 * @internal Lo conecta DATOS-1 (LIBRO-1 PR 4).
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

/** @internal Lo conecta DATOS-1 (LIBRO-1 PR 4). */
export interface DescribeVoucherDatabaseOptions extends VoucherBackupsOptions {
  /** Un momento ISO UTC, para contar lo guardado después (`savedSince`). */
  readonly since?: string;
}

/**
 * Cómo está comprobantes.db (diseño de LIBRO-1, 3.1): si existe, cuánto pesa, cuántos comprobantes tiene, las bases
 * apartadas y cuántos se guardaron después de una fecha. Mirar no crea nada ni aparta una dañada: leer una dañada da
 * `damaged`, como `findByCae`. Si la base está tomada, se reintenta como toda lectura.
 *
 * @internal Lo conecta DATOS-1 (LIBRO-1 PR 4).
 */
export async function describeVoucherDatabase(
  options: DescribeVoucherDatabaseOptions,
): Promise<VoucherDatabaseDescription> {
  const spec = vouchersDatabaseSpec(options);
  const context = () => ({
    now: options.clock.now().toISOString(),
    schema: latestVersion(VOUCHERS_MIGRATIONS),
    version: options.version,
  });
  const counts = await readExistingDatabase(spec, context, (connection) => ({
    savedSince:
      options.since === undefined
        ? undefined
        : Number(
            connection.get('SELECT count(*) AS cantidad FROM comprobantes WHERE guardado_el > :since', {
              since: options.since,
            })?.cantidad ?? 0,
          ),
    sizeBytes: statSync(spec.file).size,
    vouchers: Number(
      connection.get('SELECT count(*) AS cantidad FROM comprobantes WHERE reemplazado_por IS NULL')?.cantidad ?? 0,
    ),
  }));
  const setAside = listSetAsideFiles(spec.file).map(({ path }) => path);

  if (counts === undefined) {
    return { exists: false, setAside, vouchers: 0, ...(options.since === undefined ? {} : { savedSince: 0 }) };
  }

  return {
    exists: true,
    setAside,
    sizeBytes: counts.sizeBytes,
    vouchers: counts.vouchers,
    ...(counts.savedSince === undefined ? {} : { savedSince: counts.savedSince }),
  };
}
