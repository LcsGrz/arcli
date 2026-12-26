import { randomUUID } from 'node:crypto';

import { normalizeSearchText } from '../../lib/text/search';

import type { WriteContext } from './clients-database-access';
import type { SqliteConnection, SqliteParameters, SqliteRow } from './sqlite-driver';

/**
 * Una tabla de clientes.db con lo que se guarda para reusar (`clientes`, `items`): qué dato va en qué columna, y leer,
 * agregar, cambiar y eliminar una fila igual en todas. Cada una tiene id, alias, una columna de búsqueda, el último uso,
 * `borrado_el` y las de cuándo y con qué versión y esquema se escribió. Las reglas de cada dato y qué error dar son de su
 * store.
 */

/** `decimal`: un número exacto en texto, como los importes de los ítems de comprobantes.db. */
type ColumnKind = 'decimal' | 'int' | 'json' | 'text';

type SavedTableName = 'clientes' | 'items';

interface SavedTableSpec<Data> {
  readonly columns: ReadonlyArray<readonly [field: keyof Data & string, column: string, kind: ColumnKind]>;
  readonly name: SavedTableName;
  /** La columna para buscar y ordenar, y de qué dato sale: sin mayúsculas ni tildes. */
  readonly search: { readonly column: string; readonly field: keyof Data & string };
}

/** Lo que el store agrega a los datos al guardar. */
interface SavedStamps {
  readonly createdAt: string;
  readonly id: string;
  readonly lastUsedAt?: string;
  readonly updatedAt: string;
}

const STAMP_KEYS = new Set<string>(['createdAt', 'id', 'lastUsedAt', 'updatedAt'] satisfies Array<keyof SavedStamps>);

const isMissing = (value: unknown): value is null | undefined => value === null || value === undefined;

function encode(value: unknown, kind: ColumnKind): number | string | null {
  if (typeof value === 'number') {
    return kind === 'decimal' ? String(value) : value;
  }

  return typeof value === 'string' ? value : isMissing(value) ? null : JSON.stringify(value);
}

function decode(value: unknown, kind: ColumnKind): unknown {
  return kind === 'json' ? JSON.parse(String(value)) : kind === 'text' ? String(value) : Number(value);
}

/** Lo que eliminar conserva: la identidad de la fila y cuándo y con qué versión se escribió. */
const SAVED_ROW_IDENTITY = [
  'id',
  'creado_el',
  'actualizado_el',
  'borrado_el',
  'version_arcli_guardado',
  'version_arcli_actualizado',
  'esquema_guardado',
  'esquema_actualizado',
];

/** Lo que eliminar conserva de cada tabla. Todo lo demás se vacía. */
const KEPT_ON_REMOVE = {
  clientes: SAVED_ROW_IDENTITY,
  contactos: ['id', 'cliente_id', 'medio', 'orden', 'fuente', 'creado_el', 'actualizado_el', 'borrado_el'],
  items: SAVED_ROW_IDENTITY,
} as const;

/**
 * `col = NULL, …` de las columnas de `table` que eliminar no conserva, leídas de la base y no de una lista fija: una
 * menor que este ARCLI no conoce solo suma columnas nullable, y un dato personal nuevo también se vacía. Las NOT NULL
 * (las de la v1, como `contactos.valor`) quedan `''` o `0`.
 */
export function clearedAssignments(connection: SqliteConnection, table: keyof typeof KEPT_ON_REMOVE): string {
  const kept = new Set<string>(KEPT_ON_REMOVE[table]);

  return connection
    .all(`SELECT name, type, "notnull" FROM pragma_table_info('${table}')`)
    .filter(({ name }) => !kept.has(String(name)))
    .map(({ name, notnull, type }) => {
      const empty = Number(notnull) === 0 ? 'NULL' : /int/i.test(String(type)) ? '0' : "''";

      return `"${String(name).replace(/"/g, '""')}" = ${empty}`;
    })
    .join(', ');
}

/**
 * El `actualizado_el` de un cambio: la hora del reloj o, si no avanzó desde el anterior (dos cambios en el mismo ms,
 * o el reloj volvió atrás), un ms después. Así dos cambios nunca dejan el mismo valor y el control de concurrencia
 * de `update` no se engaña.
 */
function nextUpdatedAt(now: string, previous: string): string {
  return Date.parse(now) > Date.parse(previous) ? now : new Date(Date.parse(previous) + 1).toISOString();
}

/** Las columnas de quién y con qué esquema escribió la fila. */
const versionParameters = (context: WriteContext) => ({ esquema: context.schema, version: context.version });

/**
 * Los datos de `stored` (sin lo que agrega el store) con `changes`: lo que no está no cambia y `null` lo vacía. Sin
 * validar.
 */
export function applyChanges<Data extends object>(
  stored: Data,
  changes: { readonly [K in keyof Data]?: Data[K] | null },
): Data {
  const merged: Record<string, unknown> = Object.fromEntries(
    Object.entries(stored).filter(([key]) => !STAMP_KEYS.has(key)),
  );

  for (const [key, value] of Object.entries(changes)) {
    if (value === null) {
      delete merged[key];
    } else if (value !== undefined) {
      merged[key] = value;
    }
  }

  return merged as Data;
}

/** Leer y escribir las filas de una tabla, en la conexión y la transacción de quien llama. */
interface SavedTable<Data> {
  /** Los datos y las marcas de una fila de `find` o `list`. Lo NULL no aparece; las columnas que no conoce, tampoco. */
  decode(row: SqliteRow): Data & SavedStamps;
  /** La fila vigente con ese id. */
  find(connection: SqliteConnection, id: string): SqliteRow | undefined;
  /** Si otro vigente (que no sea `ownId`) cumple `where`, con sus parámetros. */
  hasOther(
    connection: SqliteConnection,
    where: string,
    values: Readonly<Record<string, string>>,
    ownId: string | null,
  ): boolean;
  /** Agrega una fila y devuelve su id. */
  insert(connection: SqliteConnection, data: Data, context: WriteContext): string;
  /** Las vigentes: primero las usadas, del último uso al más viejo; después el resto, por la columna de búsqueda. */
  list(connection: SqliteConnection): readonly SqliteRow[];
  /** Marca la fila como borrada y vacía sus datos. Nunca DELETE. */
  remove(connection: SqliteConnection, id: string, context: WriteContext): void;
  /** Anota el último uso de la fila vigente con ese id; si no está, `false`. */
  touch(connection: SqliteConnection, id: string, context: WriteContext): boolean;
  /** Cambia los datos de `stored`, la fila vigente recién leída adentro de la misma transacción. */
  update(connection: SqliteConnection, stored: SavedStamps, data: Data, context: WriteContext): void;
}

export function savedTable<Data extends { readonly alias?: string }>({
  columns,
  name,
  search,
}: SavedTableSpec<Data>): SavedTable<Data> {
  const dataColumns = [...columns.map(([, column]) => column), search.column];
  const columnList = dataColumns.join(', ');
  const valueList = dataColumns.map((column) => `:${column}`).join(', ');
  const assignments = dataColumns.map((column) => `${column} = :${column}`).join(', ');
  const selected = ['id', ...columns.map(([, column]) => column), 'creado_el', 'actualizado_el', 'ultimo_uso_el'];
  const select = `SELECT ${selected.join(', ')} FROM ${name}`;

  const parameters = (data: Data): SqliteParameters => {
    const text = data[search.field];

    return {
      ...Object.fromEntries(columns.map(([field, column, kind]) => [column, encode(data[field], kind)])),
      [search.column]: isMissing(text) ? null : normalizeSearchText(String(text)),
    };
  };

  return {
    hasOther(
      connection: SqliteConnection,
      where: string,
      values: Readonly<Record<string, string>>,
      ownId: string | null,
    ): boolean {
      return (
        connection.get(
          `SELECT id FROM ${name} WHERE ${where} AND borrado_el IS NULL AND (:propio IS NULL OR id <> :propio)`,
          { ...values, propio: ownId },
        ) !== undefined
      );
    },

    decode(row: SqliteRow): Data & SavedStamps {
      const data = columns
        .filter(([, column]) => !isMissing(row[column]))
        .map(([field, column, kind]) => [field, decode(row[column], kind)] as const);
      const stamps: SavedStamps = {
        createdAt: String(row.creado_el),
        id: String(row.id),
        updatedAt: String(row.actualizado_el),
        ...(isMissing(row.ultimo_uso_el) ? {} : { lastUsedAt: String(row.ultimo_uso_el) }),
      };

      return { ...stamps, ...Object.fromEntries(data) } as unknown as Data & SavedStamps;
    },

    find: (connection: SqliteConnection, id: string): SqliteRow | undefined =>
      connection.get(`${select} WHERE id = :id AND borrado_el IS NULL`, { id }),

    list: (connection: SqliteConnection): readonly SqliteRow[] =>
      connection.all(
        `${select} WHERE borrado_el IS NULL
        ORDER BY ultimo_uso_el IS NULL, ultimo_uso_el DESC, ${search.column} IS NULL, ${search.column}, id`,
      ),

    insert(connection: SqliteConnection, data: Data, context: WriteContext): string {
      const id = randomUUID();

      connection.run(
        `INSERT INTO ${name} (id, ${columnList}, creado_el, actualizado_el,
          version_arcli_guardado, version_arcli_actualizado, esquema_guardado, esquema_actualizado)
        VALUES (:id, ${valueList}, :ahora, :ahora,
          :version, :version, :esquema, :esquema)`,
        { ...parameters(data), ...versionParameters(context), ahora: context.now, id },
      );

      return id;
    },

    update(connection: SqliteConnection, stored: SavedStamps, data: Data, context: WriteContext): void {
      connection.run(
        `UPDATE ${name} SET ${assignments},
          actualizado_el = :ahora, version_arcli_actualizado = :version, esquema_actualizado = :esquema
        WHERE id = :id AND borrado_el IS NULL`,
        {
          ...parameters(data),
          ...versionParameters(context),
          ahora: nextUpdatedAt(context.now, stored.updatedAt),
          id: stored.id,
        },
      );
    },

    touch(connection: SqliteConnection, id: string, context: WriteContext): boolean {
      const { changes } = connection.run(
        `UPDATE ${name} SET ultimo_uso_el = :ahora WHERE id = :id AND borrado_el IS NULL`,
        { ahora: context.now, id },
      );

      return Number(changes) > 0;
    },

    remove(connection: SqliteConnection, id: string, context: WriteContext): void {
      connection.run(
        `UPDATE ${name} SET ${clearedAssignments(connection, name)}, borrado_el = :ahora, actualizado_el = :ahora,
          version_arcli_actualizado = :version, esquema_actualizado = :esquema
        WHERE id = :id AND borrado_el IS NULL`,
        { ...versionParameters(context), ahora: context.now, id },
      );
    },
  };
}
