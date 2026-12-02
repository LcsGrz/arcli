/**
 * La base local en SQLite como paquete (ARQ-33): lo único que se importa desde fuera de src/services/data. Los
 * puertos, las rutas y los errores son del núcleo (src/modules/vouchers/voucher-record-store.ts,
 * src/modules/clients/client-store.ts y src/modules/local-data/); acá van los adaptadores que los implementan. El
 * driver, la apertura, las migraciones, el turno entre procesos, el reintento y la base dañada son internos: ESLint no
 * deja importarlos desde afuera.
 *
 * Los `@internal` se van cuando los conecta su ticket (LIBRO-1, DATOS-1, CLIENTES-1): hasta entonces nadie de
 * producción los importa y knip los marcaría.
 */

/** @internal Lo conecta DATOS-1 (los comandos `datos` y el asistente, de interfaz). */
export { listClientBackups, listVoucherBackups, restoreClientBackup, restoreVoucherBackup } from './backups';
/** @internal Lo conecta DATOS-1 (los comandos `datos` y el asistente, de interfaz). */
export type { ClientBackupsOptions, LocalDataBackup, RestoredVoucherBackup, VoucherBackupsOptions } from './backups';
/** @internal Lo conecta DATOS-1. */
export type { BackupKind } from './backup-files';
/** @internal Lo conecta DATOS-1 (los comandos `datos` y el asistente, de interfaz). */
export { describeClientDatabase, describeVoucherDatabase } from './database-description';
/** @internal Lo conecta DATOS-1 (los comandos `datos` y el asistente, de interfaz). */
export type {
  ClientDatabaseDescription,
  DescribeClientDatabaseOptions,
  DescribeVoucherDatabaseOptions,
  VoucherDatabaseDescription,
} from './database-description';
/** @internal Lo conecta CLIENTES-1 PR 2. */
export { openSqliteClientStore } from './sqlite-client-store';
/** @internal Lo conecta CLIENTES-1 PR 2. */
export type { SqliteClientStoreOptions } from './sqlite-client-store';
export { openSqliteVoucherRecordStore } from './sqlite-voucher-record-store';
/** @internal Lo usan los tests: el CLI arma las opciones en src/cli/local-records.ts. */
export type { SqliteVoucherRecordStoreOptions } from './sqlite-voucher-record-store';
