import type { LocalDatabaseRef } from './local-data-status';

/*
 * Los comandos que se sugieren sobre una base (DATOS-1). Siempre con la base explícita: `--clientes`, o el entorno de
 * los comprobantes, con `--recibidos` si son los recibidos. Sin él, `restaurar ultima` usaría el entorno de la config, y con una base de testing dañada y la
 * config en producción restauraría producción.
 */

/** `--clientes`, `--testing` o `--recibidos --produccion`. */
function databaseFlag(database: LocalDatabaseRef): string {
  if (database.base === 'clientes') {
    return '--clientes';
  }

  return `${database.base === 'recibidos' ? '--recibidos ' : ''}--${database.environment}`;
}

/** `` `arcli datos restaurar ultima --testing` ``, o con el nombre de una copia (`<copia>`). */
export function restoreCommandFor(database: LocalDatabaseRef, backup = 'ultima'): string {
  return `\`arcli datos restaurar ${backup} ${databaseFlag(database)}\``;
}

/** `` `arcli datos copias --testing` `` o `` `arcli datos copias --clientes` ``. */
export function backupsCommandFor(database: LocalDatabaseRef): string {
  return `\`arcli datos copias ${databaseFlag(database)}\``;
}
