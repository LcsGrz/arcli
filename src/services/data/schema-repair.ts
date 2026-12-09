import { LocalDataError } from '../../modules/local-data/local-data-error';

import { inImmediateTransaction, latestVersion, readUserVersion, type SqliteMigration } from './migrations';
import type { SqliteConnection, SqliteDriver } from './sqlite-driver';

/**
 * Una tabla que falta en una base que por lo demás está sana (alguien la borró a mano): `quick_check` no lo ve, abrir
 * la encuentra bien y leerla da `damaged` (ARQ-38). Al guardar no se puede tratar igual: `save` apartaría una base
 * buena y la repondría desde una copia, perdiendo lo guardado después; y sin hacer nada, guardar en esa tabla falla
 * siempre. Así que al abrir para escribir se crean vacías las que faltan, con sus índices, sin tocar las filas de las
 * demás. Si falta una de la que dependen otras (`comprobantes`, `clientes`), lo guardado se perdió y crearla vacía lo
 * escondería: es `damaged`, y `save` de comprobantes.db la aparta y la repone como a cualquier dañada.
 *
 * Solo con la base en la última versión que conocen los pasos: la de una menor más nueva puede tener la tabla con
 * columnas que este ARCLI no conoce, y crearla con las de acá la dejaría distinta de lo que espera quien la escribió.
 * Una columna que falta no se repone (no siempre se puede sumar con ALTER TABLE: NOT NULL sin default).
 */

interface ExpectedTable {
  readonly name: string;
  readonly sql: string;
  readonly indexes: readonly string[];
}

interface ExpectedSchema {
  /** En el orden en que los crean los pasos: una tabla va después de las que referencia. */
  readonly tables: readonly ExpectedTable[];
  /** Las tablas que alguna otra referencia (`REFERENCES`). */
  readonly parents: ReadonlySet<string>;
}

const schemas = new WeakMap<readonly SqliteMigration[], ExpectedSchema>();

/** El esquema que arman los pasos, leído de una base en memoria (una vez por lista de pasos). */
function expectedSchema(driver: SqliteDriver, migrations: readonly SqliteMigration[]): ExpectedSchema {
  const cached = schemas.get(migrations);

  if (cached !== undefined) {
    return cached;
  }

  const memory = driver.open(':memory:', { timeoutMs: 0 });

  try {
    for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
      migration.up((sql) => memory.exec(sql));
    }

    // `sql IS NULL` son los índices automáticos (de PRIMARY KEY y UNIQUE), que crea la tabla.
    const rows = memory.all(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
    );
    const tables = rows
      .filter((row) => row.type === 'table')
      .map(({ name, sql }) => ({
        indexes: rows.filter((row) => row.type === 'index' && row.tbl_name === name).map((row) => String(row.sql)),
        name: String(name),
        sql: String(sql),
      }));
    const parents = new Set(
      tables.flatMap(({ name }) =>
        memory
          .all('SELECT "table" AS padre FROM pragma_foreign_key_list(:tabla)', { tabla: name })
          .map(({ padre }) => String(padre)),
      ),
    );
    const schema = { parents, tables };

    schemas.set(migrations, schema);

    return schema;
  } finally {
    memory.close();
  }
}

const tableNames = new WeakMap<readonly SqliteMigration[], readonly string[]>();

/**
 * Los nombres de los `CREATE TABLE` de los pasos, leyendo su SQL con una expresión regular, sin abrir nada. Es una
 * segunda fuente a propósito: sacarlos de `expectedSchema` obliga a abrir una base en memoria con el driver de quien
 * escribe (y los tests de fallas pasan uno falso que solo abre archivos) en la primera escritura de cada store, aunque
 * no falte nada. Así la base en memoria se abre solo si falta alguna. Puede sobrar uno (si un paso futuro borra una
 * tabla): lo que se crea sale siempre de `expectedSchema`. Si un paso crea una tabla que esto no ve, esa tabla no se
 * repondría: lo fija schema-repair.test.ts comparando con el esquema de verdad.
 *
 * @internal Exportada para ese test.
 */
export function createdTableNames(migrations: readonly SqliteMigration[]): readonly string[] {
  const cached = tableNames.get(migrations);

  if (cached !== undefined) {
    return cached;
  }

  const statements: string[] = [];

  migrations.forEach((migration) => migration.up((sql) => statements.push(sql)));

  const names = [...statements.join('\n').matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)/gi)].map(
    ([, name]) => String(name),
  );

  tableNames.set(migrations, names);

  return names;
}

function presentTables(connection: SqliteConnection): ReadonlySet<string> {
  return new Set(connection.all("SELECT name FROM sqlite_master WHERE type = 'table'").map(({ name }) => String(name)));
}

/**
 * Sin una tabla de la que dependen otras (`comprobantes`, `clientes`), la base es `damaged`. Se mira antes de migrar:
 * así no se copia como -antes-de (una copia sin esa tabla no serviría para reponerla) y sigue el camino de siempre
 * (leer da `damaged`; guardar la aparta y la repone).
 */
export function assertParentTables(
  driver: SqliteDriver,
  connection: SqliteConnection,
  spec: Pick<SchemaRepairSpec, 'file' | 'migrations'>,
): void {
  const present = presentTables(connection);

  if (createdTableNames(spec.migrations).every((name) => present.has(name))) {
    return;
  }

  const schema = expectedSchema(driver, spec.migrations);
  const parent = schema.tables.find(({ name }) => schema.parents.has(name) && !present.has(name));

  if (parent !== undefined) {
    throw new LocalDataError('damaged', `${spec.file} está dañada: falta la tabla ${parent.name}.`);
  }
}

/** Lo que `restoreMissingTables` necesita de la base. */
export interface SchemaRepairSpec {
  readonly file: string;
  readonly migrations: readonly SqliteMigration[];
  readonly eventLog: boolean;
  /**
   * Lo que la base hace en la misma transacción después de crear las tablas que faltaban (comprobantes.db: marcar sin
   * el detalle completo los comprobantes a los que podían aplicar, para que la próxima consulta los complete).
   */
  readonly afterTablesRestored?: (connection: SqliteConnection, tables: readonly string[]) => void;
}

/**
 * Crea vacías las tablas que faltan (y sus índices) en un `BEGIN IMMEDIATE`, con la versión y lo que falta releídos
 * adentro (como `migrate`): si otro proceso ya las repuso, o la base es de una menor más nueva, no hace nada. Con
 * `eventLog` anota `esquema-repuesto` (sin CAE, con las tablas). Una tabla de la que dependen otras que falta es
 * `damaged`. Ya abierta, verificada y migrada. Devuelve las tablas que creó (vacío si ninguna).
 */
export function restoreMissingTables(
  driver: SqliteDriver,
  connection: SqliteConnection,
  spec: SchemaRepairSpec,
  context: { readonly now: string; readonly version: string },
): readonly string[] {
  const present = presentTables(connection);

  // Lo de siempre: no falta nada y no se abre ninguna transacción.
  if (createdTableNames(spec.migrations).every((name) => present.has(name))) {
    return [];
  }

  const schema = expectedSchema(driver, spec.migrations);

  return inImmediateTransaction(connection, () => {
    if (readUserVersion(connection) !== latestVersion(spec.migrations)) {
      return [];
    }

    const now = presentTables(connection);
    const missing = schema.tables.filter(({ name }) => !now.has(name));
    const parent = missing.find(({ name }) => schema.parents.has(name));

    if (parent !== undefined) {
      throw new LocalDataError('damaged', `${spec.file} está dañada: falta la tabla ${parent.name}.`);
    }

    if (missing.length === 0) {
      return [];
    }

    for (const table of missing) {
      connection.exec(table.sql);
      table.indexes.forEach((sql) => connection.exec(sql));
    }

    const names = missing.map(({ name }) => name);

    spec.afterTablesRestored?.(connection, names);

    if (spec.eventLog) {
      connection.run(
        `INSERT INTO eventos (cae, tipo, ocurrido_el, version_arcli, datos)
        VALUES (NULL, 'esquema-repuesto', :ocurrido_el, :version_arcli, :datos)`,
        { datos: JSON.stringify({ tablas: names }), ocurrido_el: context.now, version_arcli: context.version },
      );
    }

    return names;
  });
}
