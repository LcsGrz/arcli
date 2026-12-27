/**
 * La base local en SQLite como paquete (ARQ-33): lo único que se importa desde fuera de src/services/data. Los
 * puertos, las rutas y los errores son del núcleo (src/modules/vouchers/voucher-record-store.ts,
 * src/modules/clients/client-store.ts y src/modules/local-data/); acá van los adaptadores que los implementan. El
 * driver, la apertura, las migraciones, el turno de las bases, el reintento y la base dañada son internos: ESLint no
 * deja importarlos desde afuera. `takeFileTurn` es ese turno para un archivo que no es una base (config.json).
 *
 * Lo que todavía no usa producción va marcado como interno hasta que lo conecta su ticket (CLIENTES-1): si no, knip
 * lo marcaría.
 */

export {
  listClientBackups,
  listReceivedBackups,
  listVoucherBackups,
  restoreClientBackup,
  restoreReceivedBackup,
  restoreVoucherBackup,
} from './backups';
/** @internal Lo usan los tests: el CLI arma las opciones en src/cli/local-data.ts. */
export type { ClientBackupsOptions } from './backups';
export type { ClientsDatabaseOptions } from './clients-database-access';
export { type ClientsCopy, copyClientsAndItems } from './copy-clients';
export {
  describeClientDatabase,
  describePendingDatabase,
  describeReceivedDatabase,
  describeVoucherDatabase,
} from './database-description';
/** @internal Lo usan los tests: el CLI arma las opciones en src/cli/local-data.ts. */
export type { DescribeVoucherDatabaseOptions } from './database-description';
export { takeFileTurn } from './database-lock';
export { type PendingRemovalOptions, withoutOpenPendings } from './pending-removal';
export { openSqliteClientStore } from './sqlite-client-store';
export { openSqliteItemStore } from './sqlite-item-store';
export { openSqlitePendingStore } from './sqlite-pending-store';
/** @internal Lo usan los tests: el CLI arma las opciones en src/cli/local-records.ts. */
export type { SqlitePendingStoreOptions } from './sqlite-pending-store';
export { openSqliteReceivedStore } from './sqlite-received-store';
export { openSqliteVoucherRecordStore } from './sqlite-voucher-record-store';
/** @internal Lo usan los tests: el CLI arma las opciones en src/cli/local-records.ts. */
export type { SqliteVoucherRecordStoreOptions } from './sqlite-voucher-record-store';
