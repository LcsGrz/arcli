-- clientes.db menor 1001 (CLIENTES-1, decidido el 1/12): lo que suma sobre clientes-v1.sql. vouchers-schema.test.ts
-- compara la base que crea el adaptador contra los dos archivos juntos. Cambiarlo es cambiar el esquema y va con otra
-- migración.
ALTER TABLE clientes ADD COLUMN nombre_fantasia TEXT;
ALTER TABLE clientes ADD COLUMN contacto TEXT;
ALTER TABLE clientes ADD COLUMN ultimo_uso_el TEXT;
CREATE INDEX clientes_por_uso ON clientes (ultimo_uso_el) WHERE borrado_el IS NULL;
PRAGMA user_version = 1001;
