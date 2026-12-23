-- recibidos.db v1, los comprobantes recibidos. sqlite-received-store.test.ts compara la base que crea el adaptador
-- contra este archivo. Cambiarlo es cambiar el esquema y va con otra migración.
CREATE TABLE metadatos (clave TEXT PRIMARY KEY, valor TEXT NOT NULL) STRICT;
CREATE TABLE migraciones (esquema INTEGER PRIMARY KEY, aplicada_el TEXT NOT NULL, version_arcli TEXT NOT NULL, copia TEXT) STRICT;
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
