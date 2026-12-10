import { LocalDataError, type LocalDataErrorReason } from '../../modules/local-data/local-data-error';

import { hasDailyBackup, writeBackup } from './backup-files';
import { type DatabaseSpec, openExistingDatabase, toLocalDataError } from './database-file';
import type { MigrationContext } from './migrations';
import { loadSqliteDriver, type SqliteConnection } from './sqlite-driver';
import { isSqliteMissingSchema } from './sqlite-errors';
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
 * lecturas de los stores (comprobantes y clientes) y `describeVoucherDatabase`. Una tabla o columna que falta en la
 * consulta es `damaged` (ARQ-38).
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
      // La consulta, ya abierta y verificada: una tabla o columna que falta es una base cambiada a mano (ARQ-38). Al
      // guardar se mira antes, al abrir (schema-repair.ts): una tabla hija se crea vacía; una columna que falta es
      // `damaged` y `save` aparta la base; en una menor más nueva, `newer-version`.
      if (isSqliteMissingSchema(error)) {
        throw new LocalDataError('damaged', `${spec.file} está dañada: ${(error as Error).message}.`, { cause: error });
      }

      throw toLocalDataError(error);
    } finally {
      connection.close();
    }
  }, writeRetry);
}
