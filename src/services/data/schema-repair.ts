import { LocalDataError } from '../../modules/local-data/local-data-error';

import { inImmediateTransaction, latestVersion, readUserVersion, type SqliteMigration } from './migrations';
import type { SqliteConnection, SqliteDriver } from './sqlite-driver';
import { hasColumns, presentTables, tableColumns } from './sqlite-schema';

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
 * Una columna que falta no se repone (no siempre se puede sumar con ALTER TABLE: NOT NULL sin default): al abrir para
 * escribir es `damaged`, y `save` aparta la base y la repone desde una copia que la tenga (`assertWritableSchema`,
 * `assertCopySchema`). En una menor más nueva, una tabla o columna que falta es `newer-version`: no se aparta (perdería
 * lo de la versión nueva) y el aviso dice que actualice ARCLI, que la repone con su esquema.
 */

interface ExpectedTable {
  readonly name: string;
  readonly sql: string;
  readonly indexes: readonly string[];
  readonly columns: readonly string[];
}

interface ExpectedSchema {
  /** En el orden en que los crean los pasos: una tabla va después de las que referencia. */
  readonly tables: readonly ExpectedTable[];
  /** Las tablas que alguna otra referencia (`REFERENCES`). */
  readonly parents: ReadonlySet<string>;
}

const schemas = new WeakMap<readonly SqliteMigration[], Map<number, ExpectedSchema>>();

/**
 * El esquema que arman los pasos hasta `upTo` (todos, si no se dice), leído de una base en memoria: una vez por
 * lista de pasos y versión.
 */
function expectedSchema(
  driver: SqliteDriver,
  migrations: readonly SqliteMigration[],
  upTo = latestVersion(migrations),
): ExpectedSchema {
  const byVersion = schemas.get(migrations) ?? new Map<number, ExpectedSchema>();
  const cached = byVersion.get(upTo);

  if (cached !== undefined) {
    return cached;
  }

  const memory = driver.open(':memory:', { timeoutMs: 0 });

  try {
    for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
      if (migration.version <= upTo) {
        migration.up((sql) => memory.exec(sql));
      }
    }

    // `sql IS NULL` son los índices automáticos (de PRIMARY KEY y UNIQUE), que crea la tabla.
    const rows = memory.all(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
    );
    const tables = rows
      .filter((row) => row.type === 'table')
      .map(({ name, sql }) => ({
        columns: tableColumns(memory, String(name)),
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

    byVersion.set(upTo, schema);
    schemas.set(migrations, byVersion);

    return schema;
  } finally {
    memory.close();
  }
}

const tableNames = new WeakMap<readonly SqliteMigration[], readonly string[]>();

/**
 * Los nombres de los `CREATE TABLE` de los pasos, leyendo su SQL con una expresión regular, sin abrir nada. Es una
 * segunda fuente a propósito: sacarlos de `expectedSchema` obliga a abrir una base en memoria con el driver de quien
 * la abre aunque no falte nada, y leer (`assertParentTables`) no la necesita: la abre solo si falta alguna. Escribir
 * sí la abre, una vez por store (`schemas` guarda por lista de pasos), para comparar las columnas
 * (`assertWritableSchema`). Puede sobrar uno (si un paso futuro borra una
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

/** Lo que le falta a la base respecto de `schema`: tablas enteras y columnas (`tabla.columna`) de las que están. */
function missingParts(
  connection: SqliteConnection,
  schema: ExpectedSchema,
): { readonly tables: readonly ExpectedTable[]; readonly columns: readonly string[] } {
  const present = presentTables(connection);

  return {
    columns: schema.tables
      // A `migraciones` sin una columna la repone `migrate` antes del próximo paso: es la historia, sin datos de nadie.
      .filter(({ name }) => present.has(name) && name !== 'migraciones')
      .flatMap(({ columns, name }) => {
        const has = new Set(tableColumns(connection, name));

        return columns.filter((column) => !has.has(column)).map((column) => `${name}.${column}`);
      }),
    tables: schema.tables.filter(({ name }) => !present.has(name)),
  };
}

/** `la columna x`, `las columnas x e y`. */
function describeColumns(columns: readonly string[]): string {
  return columns.length > 1 ? `las columnas ${columns.join(', ')}` : `la columna ${columns.join('')}`;
}

/**
 * Al abrir para escribir, ya migrada: lo que no se puede reponer. En la última versión, una columna que falta es
 * `damaged` (guardar en esa tabla fallaría siempre; `save` la aparta y la repone desde una copia que la tenga). En una
 * menor más nueva (solo suma: tiene todo lo de acá y quizás más), una tabla o columna que falta es `newer-version`: no
 * se aparta, porque la repuesta perdería lo de la versión nueva, y el ARCLI que la escribió la repone con su esquema.
 * Las tablas que faltan en la última versión las crea `restoreMissingTables`; a `migraciones` sin una columna la
 * repone `migrate` en el próximo paso.
 */
export function assertWritableSchema(
  driver: SqliteDriver,
  connection: SqliteConnection,
  spec: Pick<SchemaRepairSpec, 'file' | 'migrations'>,
): void {
  const version = readUserVersion(connection);
  const latest = latestVersion(spec.migrations);

  if (version < latest) {
    return;
  }

  const missing = missingParts(connection, expectedSchema(driver, spec.migrations));

  if (version > latest && (missing.tables.length > 0 || missing.columns.length > 0)) {
    const parts = [
      ...missing.tables.map(({ name }) => `la tabla ${name}`),
      ...(missing.columns.length > 0 ? [describeColumns(missing.columns)] : []),
    ];

    throw new LocalDataError(
      'newer-version',
      `${spec.file} es del esquema ${version}, de un ARCLI más nuevo, y le falta ${parts.join(' y ')}: actualizá ARCLI o volvé a una copia.`,
    );
  }

  if (missing.columns.length > 0) {
    throw new LocalDataError('damaged', `${spec.file} está dañada: le falta ${describeColumns(missing.columns)}.`);
  }
}

/**
 * Una copia para reponer o restaurar tiene que tener lo que arman los pasos hasta su versión (o todos, si es de una
 * menor más nueva): sin una columna o sin una tabla de la que dependen otras, la base repuesta volvería a estar dañada.
 * Una tabla hija que falta no la descarta: se crea vacía al abrir para escribir, como en la base. Si no, `damaged`.
 */
export function assertCopySchema(
  driver: SqliteDriver,
  connection: SqliteConnection,
  spec: Pick<SchemaRepairSpec, 'file' | 'migrations'>,
): void {
  const schema = expectedSchema(
    driver,
    spec.migrations,
    Math.min(readUserVersion(connection), latestVersion(spec.migrations)),
  );
  const missing = missingParts(connection, schema);
  const parent = missing.tables.find(({ name }) => schema.parents.has(name));

  if (parent !== undefined) {
    throw new LocalDataError('damaged', `${spec.file} está dañada: falta la tabla ${parent.name}.`);
  }

  if (missing.columns.length > 0) {
    throw new LocalDataError('damaged', `${spec.file} está dañada: le falta ${describeColumns(missing.columns)}.`);
  }
}

/** Las columnas de `metadatos` que se leen al abrir. */
const METADATA_COLUMNS = ['clave', 'valor'] as const;

/**
 * `metadatos` sin una de sus columnas (alguien la cambió a mano): no se puede saber de quién es la base. En la última
 * versión, o en una anterior, es `damaged` (`save` la aparta y la repone desde una copia); en una menor más nueva,
 * `newer-version`, sin apartarla (perdería lo de la versión nueva). Sin la tabla entera sigue siendo `mismatch`.
 */
export function assertMetadataColumns(
  connection: SqliteConnection,
  spec: Pick<SchemaRepairSpec, 'file' | 'migrations'>,
): void {
  if (hasColumns(connection, 'metadatos', METADATA_COLUMNS)) {
    return;
  }

  const version = readUserVersion(connection);

  throw version > latestVersion(spec.migrations)
    ? new LocalDataError(
        'newer-version',
        `${spec.file} es del esquema ${version}, de un ARCLI más nuevo, y a metadatos le falta una columna: actualizá ARCLI o volvé a una copia.`,
      )
    : new LocalDataError('damaged', `${spec.file} está dañada: a metadatos le falta una columna.`);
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
