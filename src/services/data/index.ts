/**
 * La base local en SQLite como paquete (ARQ-33): lo único que se importa desde fuera de src/services/data. Los
 * puertos, las rutas y los errores son del núcleo (src/modules/vouchers/voucher-record-store.ts,
 * src/modules/clients/client-store.ts y src/modules/local-data/); acá van los adaptadores que los implementan. El
 * driver, la apertura, las migraciones, el turno entre procesos, el reintento y la base dañada son internos: ESLint no
 * deja importarlos desde afuera.
 *
 * Lo que todavía no usa producción va marcado como interno hasta que lo conecta su ticket (CLIENTES-1): si no, knip
 * lo marcaría.
 */

export { listClientBackups, listVoucherBackups, restoreClientBackup, restoreVoucherBackup } from './backups';
/** @internal Lo usan los tests: el CLI arma las opciones en src/cli/local-data.ts. */
export type { ClientBackupsOptions } from './backups';
export { describeClientDatabase, describeVoucherDatabase } from './database-description';
/** @internal Lo usan los tests: el CLI arma las opciones en src/cli/local-data.ts. */
export type { DescribeVoucherDatabaseOptions } from './database-description';
export { openSqliteClientStore } from './sqlite-client-store';
/** @internal Lo usan los tests: el CLI arma las opciones en src/cli/local-clients.ts. */
export type { SqliteClientStoreOptions } from './sqlite-client-store';
/** @internal Todavía no lo usa producción: lo conecta la emisión, en el próximo paso de la cola de pendientes. */
export { openSqlitePendingStore } from './sqlite-pending-store';
/** @internal Como `openSqlitePendingStore`. */
export type { SqlitePendingStoreOptions } from './sqlite-pending-store';
export { openSqliteVoucherRecordStore } from './sqlite-voucher-record-store';
/** @internal Lo usan los tests: el CLI arma las opciones en src/cli/local-records.ts. */
export type { SqliteVoucherRecordStoreOptions } from './sqlite-voucher-record-store';
