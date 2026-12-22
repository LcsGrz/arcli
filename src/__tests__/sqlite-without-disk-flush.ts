/**
 * Las bases de los tests no esperan al disco. ARCLI abre con `synchronous = FULL`, `fullfsync = 1` y
 * `journal_mode = DELETE` (database-file.ts) para no perder un comprobante si se corta la luz: cada COMMIT crea, escribe,
 * sincroniza y borra el `-journal`, y en macOS pide F_FULLFSYNC. Con varios agentes o el runner de CI escribiendo a la
 * vez esas esperas se encolan: 60 aperturas con un COMMIT cada una, con load 54 (8/12), tardan 4,9 s así, 2,7 s sin
 * sincronizar y 0,7 s con el journal en memoria, y los tests que guardan muchos comprobantes se pasaban del tiempo.
 *
 * En carpetas temporales eso no prueba nada. Se cambia en `node:sqlite`, debajo del driver: los tests que miran los
 * pragmas que manda ARCLI (database-open-order) siguen viendo los de siempre. Lo que pasa si el proceso muere en medio
 * de una escritura lo prueban los e2e (`data.e2e.ts`), que corren el `dist/` sin este setup.
 *
 * El `-journal` va a memoria salvo en `src/services/data` y en los archivos de tests que tienen la línea
 * `JOURNAL_ON_DISK_MARK`: sin ella, lo que depende de poder crear ese archivo pasa en el test y falla de verdad. Por
 * ejemplo, una carpeta de solo lectura con la base ya creada (SQLITE_READONLY_DIRECTORY, 1544, `read-only`), los
 * permisos del `-journal` o un `-journal` que quedó suelto o caliente. Es una línea y no un import: los tests de afuera
 * no pueden importar lo de `src/services/data` (ARQ-33), y el setup la lee antes de que corra el archivo.
 */

/** Lo que se reemplaza en el archivo de tests que corre: el `exec` parchado es uno por proceso y lo lee en cada llamada. */
const RELAXED_SQL = Symbol.for('arcli.tests.relaxedSql');

type RelaxedSqlState = { [RELAXED_SQL]?: ReadonlyMap<string, string> };

const WITHOUT_SYNC = [
  ['PRAGMA synchronous = FULL', 'PRAGMA synchronous = OFF'],
  ['PRAGMA synchronous = EXTRA', 'PRAGMA synchronous = OFF'],
  ['PRAGMA fullfsync = 1', 'PRAGMA fullfsync = 0'],
] as const;

const JOURNAL_IN_MEMORY = ['PRAGMA journal_mode = DELETE', 'PRAGMA journal_mode = MEMORY'] as const;

function relax(journalInMemory: boolean): void {
  (globalThis as RelaxedSqlState)[RELAXED_SQL] = new Map([
    ...WITHOUT_SYNC,
    ...(journalInMemory ? [JOURNAL_IN_MEMORY] : []),
  ]);
}

/** La línea, sola, en un archivo de tests de afuera de `src/services/data` que necesita el `-journal` en disco. */
export const JOURNAL_ON_DISK_MARK = /^\/\/ arcli-tests: journal en disco$/m;

/** Lo que carga `node:sqlite`, sin avisos: es lo único que corre mientras están apagados (el de Node 22). */
function loadSqliteQuietly(): Partial<Record<'Database' | 'DatabaseSync', unknown>> {
  const original = process.emitWarning;

  process.emitWarning = (() => undefined) as typeof process.emitWarning;

  try {
    return process.getBuiltinModule('node:sqlite') as Partial<Record<'Database' | 'DatabaseSync', unknown>>;
  } finally {
    process.emitWarning = original;
  }
}

/** Para el setup: parcha `exec` una vez por proceso y elige el journal del archivo que corre. */
export function withoutDiskFlush(journalInMemory: boolean): void {
  relax(journalInMemory);

  const sqlite = loadSqliteQuietly();

  // Los dos nombres (Node 26 trae `Database` y deja `DatabaseSync` como alias): el que elija el driver queda parchado.
  for (const constructor of new Set([sqlite.Database, sqlite.DatabaseSync])) {
    if (typeof constructor !== 'function') {
      continue;
    }

    const prototype = constructor.prototype as {
      exec: (sql: string) => unknown;
      [RELAXED_SQL]?: true;
    };

    if (prototype[RELAXED_SQL]) {
      continue;
    }

    const { exec } = prototype;

    prototype[RELAXED_SQL] = true;
    prototype.exec = function (this: unknown, sql: string) {
      return exec.call(this, (globalThis as RelaxedSqlState)[RELAXED_SQL]?.get(sql) ?? sql);
    };
  }
}
