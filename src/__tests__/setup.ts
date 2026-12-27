import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, vi } from 'vitest';

import { NO_SYSTEM_VARIABLE } from '../services/process/system-guard';

import { assertConfigIsolated, assertUsualDirectoryUnused, useTemporaryHome } from './config-isolation';
import { JOURNAL_ON_DISK_MARK, withoutDiskFlush } from './sqlite-without-disk-flush';

// Ningun test toca la config real ni depende de la terminal de quien corre la suite: con FORCE_COLOR, TERM=dumb o
// ARCLI_ASCII en el entorno, las salidas esperadas cambian. Tampoco del gestor con que se corre (`bun run test` define
// npm_config_user_agent y el comando para actualizar saldria con bun).
const home = mkdtempSync(join(tmpdir(), 'arcli-test-'));

useTemporaryHome(home);
// En Bun y en un worker thread, `os.homedir()` no ve ese HOME y da la carpeta de quien corre la suite: un test con `~`
// escribía ahí. `doMock` y no `mock`: en los procesos de vitest no hace falta.
if (homedir() !== home) {
  vi.doMock('node:os', async (importOriginal) => {
    const patched = { ...(await importOriginal<typeof import('node:os')>()), homedir: () => home };

    return { ...patched, default: patched };
  });
}
// HOME solo no alcanza: `env-paths` (lo usa Conf) toma la carpeta de `os.homedir()` al cargarse, y en un worker
// thread `os.homedir()` no ve el `process.env` del worker. ARCLI_CONFIG_DIR la lee `dataDirectory()` en cada
// llamada, de donde salen la config y los cachés (TEST-14).
process.env.ARCLI_CONFIG_DIR = join(home, 'arcli');
// La tarea del sistema, las notificaciones y la ventana para confirmar: tampoco en el `arcli` que lance un test
// (system-guard.ts).
process.env[NO_SYSTEM_VARIABLE] = '1';
// Sin la variable (un test que la vacia), la carpeta de siempre no se resuelve: falla.
vi.mock('env-paths', () => ({
  default: () => {
    throw new Error('Los tests no usan la carpeta de datos real: definí ARCLI_CONFIG_DIR.');
  },
}));

// Ningún test abre el programa de correo ni una carpeta de quien lo corre. El adaptador se prueba aparte, con el proceso
// simulado (`vi.unmock`).
vi.mock('../services/email/mail-draft', () => ({
  mailDrafter: {
    open: () => Promise.reject(new Error('Los tests no abren borradores: simulá `mailDrafter`.')),
  },
}));

delete process.env.FORCE_COLOR;
delete process.env.NO_COLOR;
delete process.env.ARCLI_ASCII;
delete process.env.TERM;
delete process.env.npm_config_user_agent;

// Antes de cualquier test: si la config, los tickets o `~` se resuelven fuera del temporal, la suite falla aca. Import
// dinamico y resetModules para que los `vi.mock` de config.service de cada archivo de tests sigan aplicando.
const { dataDirectory } = await import('../cli/data-directory');
const { resolveConfigLocation } = await import('../modules/config/config.service');
const { expandTypedPath } = await import('../lib/paths/dropped-path');

assertConfigIsolated(home, { ...resolveConfigLocation({ cwd: dataDirectory() }), '~': expandTypedPath('~') });
vi.resetModules();

afterAll(() => {
  try {
    assertUsualDirectoryUnused(home);
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
});

// Ver sqlite-without-disk-flush.ts. Los de src/services/data prueban bases cortadas, journals y copias: journal en disco.
const testPath = expect.getState().testPath ?? '';

withoutDiskFlush(
  !/[\\/]src[\\/]services[\\/]data[\\/]/.test(testPath) &&
    !(existsSync(testPath) && JOURNAL_ON_DISK_MARK.test(readFileSync(testPath, 'utf8'))),
);
