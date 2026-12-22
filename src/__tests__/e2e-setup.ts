import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

import { assertUsualDirectoryUnused, useTemporaryHome } from './config-isolation';

// Los e2e lanzan el `arcli` compilado como proceso aparte, donde los mocks de setup.ts no llegan. Cada test le pasa su
// ARCLI_CONFIG_DIR; si uno se la olvida, el proceso escribe en este HOME temporal, no en la carpeta real, y falla acá.
const home = mkdtempSync(join(tmpdir(), 'arcli-e2e-home-'));

useTemporaryHome(home);
delete process.env.ARCLI_CONFIG_DIR;

afterAll(() => {
  try {
    assertUsualDirectoryUnused(home);
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
});
