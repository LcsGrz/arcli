import type { SqliteConnection } from './sqlite-driver';
import { CHILD_TABLES } from './voucher-record-rows';

/**
 * Después de reponer vacías tablas que faltaban (schema-repair.ts): los comprobantes a los que una tabla hija perdida
 * podía aplicar (los de su servicio, o todos) quedan sin el detalle completo. Así la próxima consulta no contesta con
 * una lista vacía desde la base: va a ARCA y `completeRecord` llena lo que falta. Las que no son hijas no cambian nada.
 */
export function markIncompleteAfterLostTables(connection: SqliteConnection, tables: readonly string[]): void {
  const lost = CHILD_TABLES.filter(({ table }) => tables.includes(table));

  if (lost.length === 0) {
    return;
  }

  const services = lost.some(({ service }) => service === undefined)
    ? undefined
    : [...new Set(lost.map(({ service }) => String(service)))];

  connection.run(
    services === undefined
      ? 'UPDATE comprobantes SET detalle_completo = 0 WHERE detalle_completo = 1'
      : `UPDATE comprobantes SET detalle_completo = 0 WHERE detalle_completo = 1 AND servicio IN (${services
          .map((_, index) => `:s${index}`)
          .join(', ')})`,
    Object.fromEntries((services ?? []).map((service, index) => [`s${index}`, service])),
  );
}
