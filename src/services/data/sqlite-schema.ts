import type { SqliteConnection } from './sqlite-driver';

/*
 * Lo que tiene una base, leído de SQLite: las tablas y las columnas de una. Una sola fuente para la apertura
 * (`metadatos`), los pasos (`migraciones`, `MigrationSchema.hasColumns`) y lo que falta al escribir (schema-repair.ts).
 */

/** Los nombres de las tablas de la base. */
export function presentTables(connection: SqliteConnection): ReadonlySet<string> {
  return new Set(connection.all("SELECT name FROM sqlite_master WHERE type = 'table'").map(({ name }) => String(name)));
}

/** Las columnas de `table`, en orden; sin la tabla, ninguna. */
export function tableColumns(connection: SqliteConnection, table: string): readonly string[] {
  return connection.all('SELECT name FROM pragma_table_info(:tabla)', { tabla: table }).map(({ name }) => String(name));
}

/** Si la tabla existe y tiene todas esas columnas. */
export function hasColumns(connection: SqliteConnection, table: string, columns: readonly string[]): boolean {
  const present = new Set(tableColumns(connection, table));

  return present.size > 0 && columns.every((column) => present.has(column));
}
