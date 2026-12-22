import { DATABASE_HOUSEKEEPING_DDL, type SqliteMigration } from './migrations';

/**
 * pendientes.db v1 (la referencia de los tests es __tests__/fixtures/pendientes-v1.sql). Una por CUIT y entorno. Las
 * filas no se borran: a los cerrados viejos se les vacían los datos (`vaciado_el`). Los estados y motivos no llevan
 * CHECK, así sumar uno no cambia el esquema: los controla pending-transitions.ts.
 */
const PENDING_V1_DDL = `
${DATABASE_HOUSEKEEPING_DDL}
CREATE TABLE pendientes (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  estado TEXT NOT NULL, motivo TEXT,
  origen TEXT NOT NULL,
  intento INTEGER NOT NULL CHECK (intento >= 0),
  enviado_antes INTEGER NOT NULL CHECK (enviado_antes IN (0, 1)),
  servicio TEXT NOT NULL,
  tipo_arca INTEGER NOT NULL CHECK (tipo_arca BETWEEN 1 AND 999),
  atajo TEXT,
  punto_venta INTEGER NOT NULL CHECK (punto_venta BETWEEN 1 AND 99999),
  numero INTEGER CHECK (numero IS NULL OR numero BETWEEN 1 AND 99999999),
  id_solicitud INTEGER,
  entrada TEXT CHECK (entrada IS NULL OR (json_valid(entrada) AND json_type(entrada) = 'object')),
  solicitud TEXT CHECK (solicitud IS NULL OR (json_valid(solicitud) AND json_type(solicitud) = 'object')),
  contexto TEXT CHECK (contexto IS NULL OR (json_valid(contexto) AND json_type(contexto) = 'object')),
  hallazgo TEXT CHECK (hallazgo IS NULL OR (json_valid(hallazgo) AND json_type(hallazgo) = 'object')),
  huella TEXT,
  fecha TEXT CHECK (fecha IS NULL OR fecha GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  receptor TEXT, total_centavos INTEGER, moneda TEXT,
  lote_id TEXT, lote_orden INTEGER,
  cae TEXT CHECK (cae IS NULL OR (cae <> '' AND cae NOT GLOB '*[^0-9]*')),
  error_codigo TEXT, error_texto TEXT,
  creado_el TEXT NOT NULL, enviado_el TEXT, verificado_el TEXT, cerrado_el TEXT, vaciado_el TEXT,
  version_arcli TEXT NOT NULL,
  CHECK ((lote_id IS NULL) = (lote_orden IS NULL))
) STRICT;
CREATE INDEX pendientes_por_estado ON pendientes (estado, creado_el);
`;

/** Los pasos de pendientes.db, en orden. */
export const PENDING_MIGRATIONS: readonly SqliteMigration[] = [{ version: 1000, up: (exec) => exec(PENDING_V1_DDL) }];
