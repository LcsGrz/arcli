import { LocalDataError, type LocalDataErrorReason } from '../../modules/local-data/local-data-error';

import { hasDailyBackup, writeBackup } from './backup-files';
import { type DatabaseSpec, openExistingDatabase, toLocalDataError } from './database-file';
import type { MigrationContext } from './migrations';
import { loadSqliteDriver, type SqliteConnection } from './sqlite-driver';
import { withWriteRetry, type WriteRetryOptions } from './write-retry';

/** Lo que comparten los stores de las bases locales (comprobantes y clientes): leer sin crear y la copia diaria. */

/**
 * La copia diaria, después del COMMIT: si `enabled` y es la primera escritura del día argentino. Si falla, lo guardado
 * queda igual y se devuelve la razón, para que quien llama avise.
 */
export function dailyBackup(
  connection: SqliteConnection,
  spec: DatabaseSpec,
  now: Date,
): { readonly backupFailed?: { readonly reason: LocalDataErrorReason } } {
  try {
    if (!hasDailyBackup(spec.backups, now)) {
      writeBackup(connection, spec.backups, now, 'daily');
    }

    return {};
  } catch (error) {
    const mapped = toLocalDataError(error);

    return { backupFailed: { reason: mapped instanceof LocalDataError ? mapped.reason : 'unavailable' } };
  }
}

/**
 * Lee una base que ya existe, con el reintento si está tomada; sin base, `undefined` y no se crea nada. Lo usan las
 * lecturas de los stores (comprobantes y clientes) y `describeVoucherDatabase`.
 */
export async function readExistingDatabase<T>(
  spec: DatabaseSpec,
  context: () => MigrationContext,
  query: (connection: SqliteConnection) => T,
  writeRetry?: WriteRetryOptions,
): Promise<T | undefined> {
  const driver = await loadSqliteDriver();

  return withWriteRetry(async () => {
    const connection = await openExistingDatabase(driver, spec, context());

    if (connection === undefined) {
      return undefined;
    }

    try {
      return query(connection);
    } catch (error) {
      throw toLocalDataError(error);
    } finally {
      connection.close();
    }
  }, writeRetry);
}
