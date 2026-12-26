import { clientsDatabaseAccess, type ClientsDatabaseOptions } from './clients-database-access';
import type { SqliteConnection, SqliteRow } from './sqlite-driver';

/** `ya-tiene`: el otro CUIT ya tenía clientes o ítems, y no se tocó nada. */
export type ClientsCopy =
  | { readonly clients: number; readonly items: number; readonly kind: 'copiado' }
  | { readonly kind: 'sin-datos' | 'ya-tiene' };

/** Lo vigente. La cuenta bancaria habitual de un cliente no va: es una de la config del otro CUIT. */
const QUERIES = {
  clientes: `SELECT *, json_remove(valores_por_defecto, '$.abc.cuenta') AS valores_por_defecto
    FROM clientes WHERE borrado_el IS NULL`,
  contactos: `SELECT cliente_id, medio, valor, valor_normalizado, orden, fuente, ultimo_uso_el, extras, creado_el,
    actualizado_el FROM contactos WHERE borrado_el IS NULL ORDER BY id`,
  items: 'SELECT * FROM items WHERE borrado_el IS NULL',
} as const;

type Table = keyof typeof QUERIES;

const readRows = (connection: SqliteConnection): Record<Table, readonly SqliteRow[]> => ({
  clientes: connection.all(QUERIES.clientes),
  contactos: connection.all(QUERIES.contactos),
  items: connection.all(QUERIES.items),
});

/** `REPLACE`: si ahí hubo una copia y se eliminó, quedan sus filas vacías con el mismo id. Con algo vigente no se llega. */
function insertRows(connection: SqliteConnection, table: Table, rows: readonly SqliteRow[]): void {
  for (const row of rows) {
    const columns = Object.keys(row);

    connection.run(
      `INSERT OR REPLACE INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((name) => `:${name}`).join(', ')})`,
      row,
    );
  }
}

const idsOf = (connection: SqliteConnection): Set<string> =>
  new Set(
    connection
      .all('SELECT id FROM clientes WHERE borrado_el IS NULL UNION ALL SELECT id FROM items WHERE borrado_el IS NULL')
      .map(({ id }) => String(id)),
  );

/**
 * Copia los clientes y los ítems de un CUIT a otro: desde ahí, cada uno cambia los suyos. En una sola transacción: queda
 * todo o nada. No pisa ni mezcla: si el otro ya tiene alguno, no toca nada. Las filas van con su id, así repetirla
 * después de un corte se da cuenta de que ya está hecha.
 */
export async function copyClientsAndItems(
  from: ClientsDatabaseOptions,
  to: ClientsDatabaseOptions,
): Promise<ClientsCopy> {
  const rows = await clientsDatabaseAccess(from).read(readRows);
  const own = [...(rows?.clientes ?? []), ...(rows?.items ?? [])].map(({ id }) => String(id));

  if (!rows || own.length === 0) {
    return { kind: 'sin-datos' };
  }

  return clientsDatabaseAccess(to).write((connection): ClientsCopy => {
    const existing = idsOf(connection);
    const done = { clients: rows.clientes.length, items: rows.items.length, kind: 'copiado' } as const;

    if (existing.size > 0) {
      return existing.size === own.length && own.every((id) => existing.has(id)) ? done : { kind: 'ya-tiene' };
    }

    insertRows(connection, 'clientes', rows.clientes);
    insertRows(connection, 'contactos', rows.contactos);
    insertRows(connection, 'items', rows.items);

    return done;
  });
}
