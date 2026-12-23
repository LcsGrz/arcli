import type { LocalDataRecovery, SaveSideEffects } from '../../modules/vouchers/voucher-record-store';

import { openRecoveringDatabase } from './damaged';
import { type DatabaseSpec, toLocalDataError } from './database-file';
import { inImmediateTransaction, type MigrationContext } from './migrations';
import { loadSqliteDriver, type SqliteConnection } from './sqlite-driver';
import { dailyBackup } from './store-operations';
import { withWriteRetry, type WriteRetryOptions } from './write-retry';

/**
 * Una escritura en un `BEGIN IMMEDIATE`, creando la base o reponiendo una dañada si hace falta, con la copia diaria
 * después del COMMIT. Devuelve también lo que pasó además (`recovered`, `backupFailed`). La usan comprobantes.db y
 * recibidos.db.
 */
export async function writeRecoveringDatabase<T, C extends MigrationContext>(
  {
    backups,
    context,
    retry,
    spec,
  }: {
    readonly backups?: { readonly enabled: boolean };
    readonly context: () => C;
    readonly retry: WriteRetryOptions;
    readonly spec: DatabaseSpec;
  },
  work: (connection: SqliteConnection, saveContext: C) => T,
): Promise<{ readonly effects: SaveSideEffects; readonly result: T }> {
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
      spec,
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
      const backup = backups?.enabled ? dailyBackup(connection, spec, new Date(saveContext.now)) : {};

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
