import { DATABASE_HOUSEKEEPING_DDL, type SqliteMigration } from './migrations';

/**
 * recibidos.db v1 (la referencia de los tests es __tests__/fixtures/recibidos-v1.sql). Una por CUIT y entorno. La
 * numeración es de cada emisor: la clave es su documento con el tipo, el punto de venta y el número. Los importes son
 * en pesos, como los trae el archivo; NULL es "sin informar".
 */
const RECEIVED_V1_DDL = `
${DATABASE_HOUSEKEEPING_DDL}
CREATE TABLE recibidos (
  emisor_tipo_documento INTEGER NOT NULL,
  emisor_numero_documento TEXT NOT NULL CHECK (emisor_numero_documento <> '' AND emisor_numero_documento NOT GLOB '*[^0-9]*'),
  tipo_arca INTEGER NOT NULL CHECK (tipo_arca BETWEEN 1 AND 999),
  punto_venta INTEGER NOT NULL CHECK (punto_venta BETWEEN 1 AND 99999),
  numero INTEGER NOT NULL CHECK (numero BETWEEN 1 AND 99999999),
  cae TEXT NOT NULL CHECK (cae <> '' AND cae NOT GLOB '*[^0-9]*'),
  fecha TEXT NOT NULL CHECK (fecha GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  emisor_nombre TEXT,
  moneda_original TEXT, cotizacion TEXT,
  total_centavos INTEGER NOT NULL,
  neto_centavos INTEGER, no_gravado_centavos INTEGER, exento_centavos INTEGER, iva_centavos INTEGER, tributos_centavos INTEGER,
  alicuotas_iva TEXT CHECK (alicuotas_iva IS NULL OR json_valid(alicuotas_iva)),
  guardado_el TEXT NOT NULL, actualizado_el TEXT NOT NULL,
  version_arcli_guardado TEXT NOT NULL, version_arcli_actualizado TEXT NOT NULL,
  PRIMARY KEY (emisor_tipo_documento, emisor_numero_documento, tipo_arca, punto_venta, numero)
) STRICT;
CREATE INDEX recibidos_por_fecha ON recibidos (fecha);
`;

/** Los pasos de recibidos.db, en orden. */
export const RECEIVED_MIGRATIONS: readonly SqliteMigration[] = [{ version: 1000, up: (exec) => exec(RECEIVED_V1_DDL) }];
