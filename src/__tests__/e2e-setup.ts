import type * as ChildProcess from 'node:child_process';
import type { SpawnOptions } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, vi } from 'vitest';

import { NO_SYSTEM_VARIABLE } from '../services/process/system-guard';
import { type Launch, withProgram } from '../testing/arcli-program';

import { assertUsualDirectoryUnused, useTemporaryHome } from './config-isolation';

// Los e2e lanzan el `arcli` compilado como proceso aparte, donde los mocks de setup.ts no llegan. Cada test le pasa su
// ARCLI_CONFIG_DIR; si uno se la olvida, el proceso escribe en este HOME temporal, no en la carpeta real, y falla acá.
const home = mkdtempSync(join(tmpdir(), 'arcli-e2e-home-'));

useTemporaryHome(home);
delete process.env.ARCLI_CONFIG_DIR;
// Ninguno instala la tarea, muestra una notificación ni abre una ventana en la computadora de quien corre los tests.
process.env[NO_SYSTEM_VARIABLE] = '1';

afterAll(() => {
  try {
    assertUsualDirectoryUnused(home);
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
});

// Con ARCLI_PROGRAMA (`bun run programa:probar`), los mismos tests lanzan ese programa armado en lugar de `node dist/`.
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof ChildProcess>();
  const throughProgram =
    <Result>(launch: (...args: Launch) => Result) =>
    (command: string, args: readonly string[], options: SpawnOptions = {}) =>
      launch(...withProgram(process.env.ARCLI_PROGRAMA, [command, args, options]));

  return { ...real, spawn: throughProgram(real.spawn), spawnSync: throughProgram(real.spawnSync) };
});
