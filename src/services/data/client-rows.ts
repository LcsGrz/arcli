import { normalizeSearchText } from '../../lib/text/search';
import type { ClientData, StoredClient } from '../../modules/clients/client-store';

import { normalizeEmail, normalizePhone } from './client-validation';
import type { SqliteConnection, SqliteParameters } from './sqlite-driver';

/**
 * Las filas de un cliente en clientes.db 1001 (CLIENTES-1): qué dato de `ClientData` va en qué columna de `clientes`,
 * y los emails y el teléfono en `contactos`. Las reglas (únicos, concurrencia, eliminar) están en
 * sqlite-client-store.ts y la validación en client-validation.ts.
 */

type ColumnKind = 'int' | 'json' | 'text';

type ScalarField = Exclude<keyof ClientData, 'emails' | 'telefono'>;

/** Las columnas de `clientes` con un dato del cliente; `nombre_busqueda` sale de `nombre`. */
const DATA_COLUMNS: ReadonlyArray<readonly [field: ScalarField, column: string, kind: ColumnKind]> = [
  ['tipoDocumento', 'tipo_documento', 'int'],
  ['numeroDocumento', 'numero_documento', 'text'],
  ['nombre', 'nombre', 'text'],
  ['nombreFantasia', 'nombre_fantasia', 'text'],
  ['alias', 'alias', 'text'],
  ['domicilio', 'domicilio', 'text'],
  ['condicionIva', 'condicion_iva', 'int'],
  ['pais', 'pais', 'int'],
  ['cuitPais', 'cuit_pais', 'text'],
  ['idImpositivo', 'id_impositivo', 'text'],
  ['contacto', 'contacto', 'text'],
  ['valoresPorDefecto', 'valores_por_defecto', 'json'],
  ['notas', 'notas', 'text'],
  ['padronConsultadoEl', 'padron_consultado_el', 'text'],
  ['extras', 'extras', 'json'],
];

/** Lo que se lee de `clientes`, con columnas nombradas. */
export const CLIENT_COLUMNS = [
  'id',
  ...DATA_COLUMNS.map(([, column]) => column),
  'creado_el',
  'actualizado_el',
  'ultimo_uso_el',
].join(', ');

type Row = Readonly<Record<string, unknown>>;

/** Los medios de `contactos` que usa ARCLI; lo que se carga a mano es `fuente = 'manual'`. */
type ContactMedium = 'email' | 'telefono';

interface ClientContacts {
  readonly emails: string[];
  telefono?: string;
}

/** Los parámetros de las columnas de datos: lo que no está va NULL. */
export function dataParameters(client: ClientData): SqliteParameters {
  const parameters: Record<string, number | string | null> = {
    nombre_busqueda: client.nombre === undefined ? null : normalizeSearchText(client.nombre),
  };

  for (const [field, column, kind] of DATA_COLUMNS) {
    const value = client[field];

    parameters[column] =
      value === undefined ? null : kind === 'json' ? JSON.stringify(value) : (value as number | string);
  }

  return parameters;
}

/** `col = :col, …` de las columnas de datos y la de búsqueda, para un UPDATE. */
export const DATA_ASSIGNMENTS = [...DATA_COLUMNS.map(([, column]) => column), 'nombre_busqueda']
  .map((column) => `${column} = :${column}`)
  .join(', ');

/** Las columnas de datos y la de búsqueda, y sus parámetros, para un INSERT. */
export const DATA_INSERT = {
  columns: [...DATA_COLUMNS.map(([, column]) => column), 'nombre_busqueda'].join(', '),
  values: [...DATA_COLUMNS.map(([, column]) => `:${column}`), ':nombre_busqueda'].join(', '),
};

/**
 * Lo que eliminar conserva de cada tabla: la identidad de la fila, a quién pertenece y cuándo y con qué versión se
 * escribió. Todo lo demás se vacía.
 */
const KEPT_ON_REMOVE = {
  clientes: [
    'id',
    'creado_el',
    'actualizado_el',
    'borrado_el',
    'version_arcli_guardado',
    'version_arcli_actualizado',
    'esquema_guardado',
    'esquema_actualizado',
  ],
  contactos: ['id', 'cliente_id', 'medio', 'orden', 'fuente', 'creado_el', 'actualizado_el', 'borrado_el'],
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

/** Un cliente de su fila y sus contactos. Lo NULL no aparece; las columnas que no conoce, tampoco. */
export function decodeClient(row: Row, contacts: ClientContacts | undefined): StoredClient {
  const client: Record<string, unknown> = {
    createdAt: String(row.creado_el),
    id: String(row.id),
    updatedAt: String(row.actualizado_el),
  };

  for (const [field, column, kind] of DATA_COLUMNS) {
    const value = row[column];

    if (value !== null && value !== undefined) {
      client[field] = kind === 'json' ? JSON.parse(String(value)) : kind === 'int' ? Number(value) : String(value);
    }
  }

  if (row.ultimo_uso_el !== null && row.ultimo_uso_el !== undefined) {
    client.lastUsedAt = String(row.ultimo_uso_el);
  }

  if (contacts !== undefined && contacts.emails.length > 0) {
    client.emails = contacts.emails;
  }

  if (contacts?.telefono !== undefined) {
    client.telefono = contacts.telefono;
  }

  return client as unknown as StoredClient;
}

/** Los contactos vigentes de esos clientes (todos si no se dice cuáles), por cliente y en su orden. */
export function readContacts(connection: SqliteConnection, clientId?: string): Map<string, ClientContacts> {
  const rows = connection.all(
    `SELECT cliente_id, medio, valor FROM contactos
    WHERE borrado_el IS NULL ${clientId === undefined ? '' : 'AND cliente_id = :cliente_id'}
    ORDER BY cliente_id, medio, orden, id`,
    clientId === undefined ? {} : { cliente_id: clientId },
  );
  const byClient = new Map<string, ClientContacts>();

  for (const row of rows) {
    const id = String(row.cliente_id);
    const contacts = byClient.get(id) ?? { emails: [] };

    byClient.set(id, contacts);

    if (row.medio === 'email') {
      contacts.emails.push(String(row.valor));
    } else if (row.medio === 'telefono') {
      contacts.telefono ??= String(row.valor);
    }
  }

  return byClient;
}

interface WriteContext {
  readonly now: string;
}

/**
 * Deja vigentes exactamente `values` de ese medio, en ese orden: el que ya estaba (mismo valor normalizado) se
 * actualiza, el nuevo se agrega y el que ya no está se marca `borrado_el` y se vacía como al eliminar
 * (`clearedAssignments`: `valor` y `valor_normalizado` son NOT NULL y quedan `''`), para que un dato de un tercero no
 * quede en la base. Nunca DELETE.
 */
function syncContacts(
  connection: SqliteConnection,
  clientId: string,
  medium: ContactMedium,
  values: readonly string[],
  context: WriteContext,
): void {
  const normalize = medium === 'email' ? normalizeEmail : normalizePhone;
  const existing = new Map(
    connection
      .all(
        'SELECT id, valor_normalizado FROM contactos WHERE cliente_id = :cliente_id AND medio = :medio AND borrado_el IS NULL',
        { cliente_id: clientId, medio: medium },
      )
      .map((row) => [String(row.valor_normalizado), Number(row.id)]),
  );
  const wanted = new Set(values.map(normalize));

  for (const [normalized, id] of existing) {
    if (!wanted.has(normalized)) {
      clearContact(connection, `id = :id`, { id }, context);
    }
  }

  values.forEach((valor, orden) => {
    const normalized = normalize(valor);
    const id = existing.get(normalized);

    if (id === undefined) {
      connection.run(
        `INSERT INTO contactos (cliente_id, medio, valor, valor_normalizado, orden, fuente, creado_el, actualizado_el)
        VALUES (:cliente_id, :medio, :valor, :valor_normalizado, :orden, 'manual', :ahora, :ahora)`,
        { ahora: context.now, cliente_id: clientId, medio: medium, orden, valor, valor_normalizado: normalized },
      );
    } else {
      connection.run(
        `UPDATE contactos SET valor = :valor, orden = :orden, actualizado_el = :ahora
        WHERE id = :id AND (valor <> :valor OR orden <> :orden)`,
        { ahora: context.now, id, orden, valor },
      );
    }
  });
}

/** Los emails y el teléfono del cliente, como quedan. */
export function writeContacts(
  connection: SqliteConnection,
  clientId: string,
  client: ClientData,
  context: WriteContext,
): void {
  syncContacts(connection, clientId, 'email', client.emails ?? [], context);
  syncContacts(connection, clientId, 'telefono', client.telefono === undefined ? [] : [client.telefono], context);
}

/** Marca borrados y vacía los contactos vigentes que cumplen `where`. */
function clearContact(
  connection: SqliteConnection,
  where: string,
  parameters: SqliteParameters,
  context: WriteContext,
): void {
  connection.run(
    `UPDATE contactos SET ${clearedAssignments(connection, 'contactos')}, borrado_el = :ahora, actualizado_el = :ahora
    WHERE ${where} AND borrado_el IS NULL`,
    { ...parameters, ahora: context.now },
  );
}

/** Todos los contactos vigentes del cliente, borrados y vacíos: lo que hace eliminar. */
export function clearAllContacts(connection: SqliteConnection, clientId: string, context: WriteContext): void {
  clearContact(connection, 'cliente_id = :cliente_id', { cliente_id: clientId }, context);
}
