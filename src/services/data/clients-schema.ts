import { DATABASE_HOUSEKEEPING_DDL, type SqliteMigration } from './migrations';

/**
 * clientes.db v1 (ARQ-12, esquema aprobado el 26/11; la referencia de los tests es __tests__/fixtures/clientes-v1.sql).
 * Una por CUIT, compartida entre entornos. Se borra con `borrado_el`, nunca con DELETE; los valores por defecto van con
 * la forma de `--cargar` por familia. La llena CLIENTES-1.
 */
const CLIENTS_V1_DDL = `
${DATABASE_HOUSEKEEPING_DDL}
CREATE TABLE clientes (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  tipo_documento INTEGER,
  numero_documento TEXT CHECK (numero_documento IS NULL OR (numero_documento <> '' AND numero_documento NOT GLOB '*[^0-9]*')),
  nombre TEXT, nombre_busqueda TEXT, alias TEXT, domicilio TEXT, condicion_iva INTEGER,
  pais INTEGER, cuit_pais TEXT, id_impositivo TEXT,
  valores_por_defecto TEXT CHECK (valores_por_defecto IS NULL OR (json_valid(valores_por_defecto) AND json_type(valores_por_defecto) = 'object')),
  notas TEXT, padron_consultado_el TEXT,
  extras TEXT CHECK (extras IS NULL OR (json_valid(extras) AND json_type(extras) = 'object')),
  creado_el TEXT NOT NULL, actualizado_el TEXT NOT NULL, borrado_el TEXT,
  version_arcli_guardado TEXT NOT NULL, version_arcli_actualizado TEXT NOT NULL,
  esquema_guardado INTEGER NOT NULL, esquema_actualizado INTEGER NOT NULL) STRICT;
CREATE UNIQUE INDEX clientes_por_documento ON clientes (tipo_documento, numero_documento) WHERE numero_documento IS NOT NULL AND borrado_el IS NULL;
CREATE UNIQUE INDEX clientes_por_alias ON clientes (alias) WHERE alias IS NOT NULL AND borrado_el IS NULL;
CREATE INDEX clientes_por_nombre ON clientes (nombre_busqueda) WHERE borrado_el IS NULL;
CREATE INDEX clientes_del_exterior ON clientes (pais, id_impositivo) WHERE pais IS NOT NULL;
CREATE TABLE contactos (id INTEGER PRIMARY KEY, cliente_id TEXT NOT NULL REFERENCES clientes (id),
  medio TEXT NOT NULL, valor TEXT NOT NULL, valor_normalizado TEXT NOT NULL, orden INTEGER NOT NULL,
  fuente TEXT NOT NULL, ultimo_uso_el TEXT, extras TEXT CHECK (extras IS NULL OR json_valid(extras)),
  creado_el TEXT NOT NULL, actualizado_el TEXT NOT NULL, borrado_el TEXT) STRICT;
CREATE UNIQUE INDEX contactos_sin_repetir ON contactos (cliente_id, medio, valor_normalizado) WHERE borrado_el IS NULL;
`;

/**
 * La menor 1001 (CLIENTES-1, decidido el 1/12): solo suma columnas nullable y un índice no único, así que un ARCLI de
 * la v1 la sigue leyendo y escribiendo (no las conoce y quedan NULL en lo que guarde). El nombre de fantasía se muestra
 * y se busca; el último uso ordena la lista (`clientes_por_uso`, solo los vigentes); la persona de contacto es un texto
 * del cliente, como el domicilio, y no un medio de `contactos`. El teléfono no necesita columna: va en `contactos` con
 * `medio = 'telefono'`, como los emails. La referencia de los tests es __tests__/fixtures/clientes-1001.sql.
 */
const CLIENTS_1001_DDL = `
ALTER TABLE clientes ADD COLUMN nombre_fantasia TEXT;
ALTER TABLE clientes ADD COLUMN contacto TEXT;
ALTER TABLE clientes ADD COLUMN ultimo_uso_el TEXT;
CREATE INDEX clientes_por_uso ON clientes (ultimo_uso_el) WHERE borrado_el IS NULL;
`;

/**
 * La menor 1002: los ítems guardados (`arcli items`), en la misma base que los clientes para heredar sus copias. Solo
 * suma una tabla: un ARCLI de la 1001 sigue usando los clientes. `precio` es un decimal exacto en texto, como en los
 * ítems de comprobantes.db; `moneda`, el código de ARCA. Lo que ARCLI escribe siempre es NOT NULL: al eliminar queda
 * `''`. La referencia de los tests es __tests__/fixtures/clientes-1002.sql.
 */
const CLIENTS_1002_DDL = `
CREATE TABLE items (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  alias TEXT, descripcion TEXT NOT NULL, descripcion_busqueda TEXT NOT NULL,
  precio TEXT NOT NULL, moneda TEXT NOT NULL, unidad TEXT NOT NULL, codigo TEXT, ultimo_uso_el TEXT,
  extras TEXT CHECK (extras IS NULL OR (json_valid(extras) AND json_type(extras) = 'object')),
  creado_el TEXT NOT NULL, actualizado_el TEXT NOT NULL, borrado_el TEXT,
  version_arcli_guardado TEXT NOT NULL, version_arcli_actualizado TEXT NOT NULL,
  esquema_guardado INTEGER NOT NULL, esquema_actualizado INTEGER NOT NULL) STRICT;
CREATE UNIQUE INDEX items_por_alias ON items (alias) WHERE alias IS NOT NULL AND borrado_el IS NULL;
`;

/** Los pasos de clientes.db, en orden. */
export const CLIENTS_MIGRATIONS: readonly SqliteMigration[] = [
  { version: 1000, up: (exec) => exec(CLIENTS_V1_DDL) },
  { version: 1001, up: (exec) => exec(CLIENTS_1001_DDL) },
  { version: 1002, up: (exec) => exec(CLIENTS_1002_DDL) },
];
