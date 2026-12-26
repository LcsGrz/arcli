import { z } from 'zod';

import { clientsDatabaseAccess, type ClientsDatabaseOptions } from './clients-database-access';
import type { SqliteConnection, SqliteRow } from './sqlite-driver';

/** `ya-tiene`: el otro CUIT ya tenía clientes o ítems, y no se tocó nada. */
export type ClientsCopy =
  | {
      readonly clients: number;
      readonly items: number;
      readonly kind: 'copiado';
      /** De los clientes, los que tenían una cuenta bancaria habitual, que no se copia. */
      readonly withoutAccount: number;
    }
  | { readonly kind: 'sin-datos' | 'ya-tiene' };

const STAMPS = [
  ...['ultimo_uso_el', 'extras', 'creado_el', 'actualizado_el'],
  ...['version_arcli_guardado', 'version_arcli_actualizado', 'esquema_guardado', 'esquema_actualizado'],
] as const;

/**
 * Las columnas que se copian: todas menos `borrado_el`, porque va solo lo vigente. El id de un contacto lo da la base (un
 * test las compara con las del esquema).
 *
 * @internal Exportado para los tests.
 */
export const COPIED_COLUMNS = {
  clientes: [
    ...['id', 'tipo_documento', 'numero_documento', 'nombre', 'nombre_busqueda', 'nombre_fantasia', 'alias'],
    ...['domicilio', 'condicion_iva', 'pais', 'cuit_pais', 'id_impositivo', 'contacto', 'valores_por_defecto'],
    ...['notas', 'padron_consultado_el', ...STAMPS],
  ],
  contactos: [
    ...['cliente_id', 'medio', 'valor', 'valor_normalizado', 'orden', 'fuente', 'ultimo_uso_el', 'extras'],
    ...['creado_el', 'actualizado_el'],
  ],
  items: [...['id', 'alias', 'descripcion', 'descripcion_busqueda', 'precio', 'moneda', 'unidad', 'codigo', ...STAMPS]],
} as const satisfies Record<string, readonly string[]>;

type Table = keyof typeof COPIED_COLUMNS;

const TABLES = ['clientes', 'contactos', 'items'] as const satisfies readonly Table[];

const habitualSchema = z.looseObject({ abc: z.looseObject({}).optional() });

/** La cuenta bancaria habitual de un cliente no va: es una de la config del otro CUIT. */
function withoutAccount(client: SqliteRow): SqliteRow {
  const saved = client.valores_por_defecto;

  if (typeof saved !== 'string') {
    return client;
  }

  const { abc, ...rest } = habitualSchema.parse(JSON.parse(saved));

  if (abc?.cuenta === undefined) {
    return client;
  }

  // `JSON.stringify` no escribe lo que está en `undefined`.
  return { ...client, valores_por_defecto: JSON.stringify({ abc: { ...abc, cuenta: undefined }, ...rest }) };
}

interface CopiedRows extends Record<Table, readonly SqliteRow[]> {
  readonly withoutAccount: number;
}

const readRows = (connection: SqliteConnection): CopiedRows => {
  const read = (table: Table) =>
    connection.all(`SELECT ${COPIED_COLUMNS[table].join(', ')} FROM ${table} WHERE borrado_el IS NULL ORDER BY id`);

  const saved = read('clientes');
  const clientes = saved.map(withoutAccount);

  return {
    clientes,
    contactos: read('contactos'),
    items: read('items'),
    withoutAccount: clientes.filter((client, index) => client !== saved[index]).length,
  };
};

/** Con el id ya usado: ahí hubo una copia y se eliminó, y la fila quedó vacía. Con algo vigente no se llega. */
function insertRows(connection: SqliteConnection, table: Table, rows: readonly SqliteRow[]): void {
  const columns: readonly string[] = COPIED_COLUMNS[table];
  const values = columns.map((name) => `:${name}`).join(', ');
  const assignments = columns.map((name) => `${name} = excluded.${name}`).join(', ');

  for (const row of rows) {
    connection.run(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${values})
      ON CONFLICT (id) DO UPDATE SET ${assignments}, borrado_el = NULL`,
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
 * después de un corte se da cuenta de que ya está hecha. `onRead` avisa que la primera base ya se leyó: lo que falle
 * después es de la otra.
 */
export async function copyClientsAndItems(
  from: ClientsDatabaseOptions,
  to: ClientsDatabaseOptions,
  onRead: () => void = () => undefined,
): Promise<ClientsCopy> {
  const rows = await clientsDatabaseAccess(from).read(readRows);

  onRead();

  const own = [...(rows?.clientes ?? []), ...(rows?.items ?? [])].map(({ id }) => String(id));

  if (!rows || own.length === 0) {
    return { kind: 'sin-datos' };
  }

  return clientsDatabaseAccess(to).write((connection): ClientsCopy => {
    const existing = idsOf(connection);
    const done = {
      clients: rows.clientes.length,
      items: rows.items.length,
      kind: 'copiado',
      withoutAccount: rows.withoutAccount,
    } as const;

    if (existing.size > 0) {
      return existing.size === own.length && own.every((id) => existing.has(id)) ? done : { kind: 'ya-tiene' };
    }

    TABLES.forEach((table) => insertRows(connection, table, rows[table]));

    return done;
  });
}
