import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, vi } from 'vitest';

import { assertConfigIsolated } from './config-isolation';

// Ningun test toca la config real ni depende de la terminal de quien corre la suite: con FORCE_COLOR, TERM=dumb o
// ARCLI_ASCII en el entorno, las salidas esperadas cambian. Tampoco del gestor con que se corre (`yarn test` define
// npm_config_user_agent y el comando para actualizar saldria con yarn).
const home = mkdtempSync(join(tmpdir(), 'arcli-test-'));

process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.APPDATA = join(home, 'AppData', 'Roaming');
process.env.XDG_CONFIG_HOME = join(home, '.config');
// HOME solo no alcanza: `env-paths` (lo usa Conf) toma la carpeta de `os.homedir()` al cargarse, y en un worker
// thread `os.homedir()` no ve el `process.env` del worker. ARCLI_CONFIG_DIR la lee `dataDirectory()` en cada
// llamada, de donde salen la config y los cachés (TEST-14).
process.env.ARCLI_CONFIG_DIR = join(home, 'arcli');
// Sin la variable (un test que la vacia), la carpeta de siempre no se resuelve: falla.
vi.mock('env-paths', () => ({
  default: () => {
    throw new Error('Los tests no usan la carpeta de datos real: definí ARCLI_CONFIG_DIR.');
  },
}));

delete process.env.FORCE_COLOR;
delete process.env.NO_COLOR;
delete process.env.ARCLI_ASCII;
delete process.env.TERM;
delete process.env.npm_config_user_agent;

// Antes de cualquier test: si la config o los tickets se resuelven fuera del temporal, la suite falla aca. Import
// dinamico y resetModules para que los `vi.mock` de config.service de cada archivo de tests sigan aplicando.
const { dataDirectory } = await import('../cli/data-directory');
const { resolveConfigLocation } = await import('../modules/config/config.service');

assertConfigIsolated(home, resolveConfigLocation({ cwd: dataDirectory() }));
vi.resetModules();

afterAll(() => {
  rmSync(home, { force: true, recursive: true });
});

/** Cómo abre las bases el archivo de tests que corre: el `exec` parchado es uno por proceso y lo lee en cada llamada. */
const RELAXED_SQL = Symbol.for('arcli.tests.relaxedSql');

type RelaxedSqlState = { [RELAXED_SQL]?: ReadonlyMap<string, string> };

/**
 * Las bases de los tests no esperan al disco. ARCLI abre con `synchronous = FULL`, `fullfsync = 1` y
 * `journal_mode = DELETE` (database-file.ts) para no perder un comprobante si se corta la luz: cada COMMIT crea, escribe,
 * sincroniza y borra el `-journal`, y en macOS pide F_FULLFSYNC. Con varios agentes o el runner de CI escribiendo a la
 * vez esas esperas se encolan: 60 aperturas con un COMMIT cada una, con load 54 (8/12), tardan 4,9 s así, 2,7 s sin
 * sincronizar y 0,7 s con el journal en memoria, y los tests que guardan muchos comprobantes se pasaban del tiempo.
 *
 * En carpetas temporales eso no prueba nada. Se cambia en `node:sqlite`, debajo del driver: los tests que miran los
 * pragmas que manda ARCLI (database-open-order) siguen viendo los de siempre. Los de `src/services/data` mantienen el
 * `-journal` en disco (prueban bases cortadas, journals calientes y copias); el resto lo lleva a memoria. Lo que pasa si
 * el proceso muere en medio de una escritura lo prueban los e2e (`data.e2e.ts`), que corren el `dist/` sin este setup.
 */
function withoutDiskFlush(journalInMemory: boolean): void {
  (globalThis as RelaxedSqlState)[RELAXED_SQL] = new Map([
    ['PRAGMA synchronous = FULL', 'PRAGMA synchronous = OFF'],
    ['PRAGMA fullfsync = 1', 'PRAGMA fullfsync = 0'],
    ...(journalInMemory ? [['PRAGMA journal_mode = DELETE', 'PRAGMA journal_mode = MEMORY'] as const] : []),
  ]);

  const original = process.emitWarning;

  // Sin el aviso experimental de Node 22 al cargarlo, como `loadSqlite` de los fixtures.
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    if (!String(warning).includes('SQLite')) {
      Reflect.apply(original, process, [warning, ...rest]);
    }
  }) as typeof process.emitWarning;

  try {
    const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite') & {
      readonly Database?: typeof import('node:sqlite').DatabaseSync;
    };
    const prototype = (sqlite.Database ?? sqlite.DatabaseSync).prototype as typeof sqlite.DatabaseSync.prototype & {
      [RELAXED_SQL]?: true;
    };

    if (prototype[RELAXED_SQL]) {
      return;
    }

    const { exec } = prototype;

    prototype[RELAXED_SQL] = true;
    prototype.exec = function (this: typeof prototype, sql: string) {
      return exec.call(this, (globalThis as RelaxedSqlState)[RELAXED_SQL]?.get(sql) ?? sql);
    };
  } finally {
    process.emitWarning = original;
  }
}

withoutDiskFlush(!/[\\/]src[\\/]services[\\/]data[\\/]/.test(expect.getState().testPath ?? ''));
