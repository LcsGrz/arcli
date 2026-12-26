-- clientes.db menor 1002 (ítems guardados): lo que suma sobre clientes-v1.sql y clientes-1001.sql.
-- vouchers-schema.test.ts compara la base que crea el adaptador contra los tres archivos juntos. Cambiarlo es cambiar el
-- esquema y va con otra migración.
CREATE TABLE items (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  alias TEXT, descripcion TEXT NOT NULL, descripcion_busqueda TEXT NOT NULL,
  precio TEXT NOT NULL, moneda TEXT NOT NULL, unidad TEXT NOT NULL, codigo TEXT, ultimo_uso_el TEXT,
  extras TEXT CHECK (extras IS NULL OR (json_valid(extras) AND json_type(extras) = 'object')),
  creado_el TEXT NOT NULL, actualizado_el TEXT NOT NULL, borrado_el TEXT,
  version_arcli_guardado TEXT NOT NULL, version_arcli_actualizado TEXT NOT NULL,
  esquema_guardado INTEGER NOT NULL, esquema_actualizado INTEGER NOT NULL) STRICT;
CREATE UNIQUE INDEX items_por_alias ON items (alias) WHERE alias IS NOT NULL AND borrado_el IS NULL;
PRAGMA user_version = 1002;
