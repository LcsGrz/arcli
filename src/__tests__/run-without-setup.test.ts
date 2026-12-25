import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { assertUsualDirectoryUnused } from './config-isolation';

/**
 * vitest y `bun test` buscan su config solo en la carpeta donde se corren: desde otra (`src`, la de arriba del repo) no
 * cargan setup.ts: `dataDirectory()` falla en vez de abrir la carpeta de datos real. Acá un test que abre la config corre en un proceso
 * aparte, en una carpeta sin config y con un HOME de prueba.
 */
const PROBE = 'sonda.test.ts';

let home: string;
let workingDirectory: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'arcli-sin-setup-home-'));
  workingDirectory = realpathSync.native(mkdtempSync(join(tmpdir(), 'arcli-sin-setup-')));
});

afterEach(() => {
  rmSync(home, { force: true, recursive: true });
  rmSync(workingDirectory, { force: true, recursive: true });
});

function runProbe(configDirectory?: string) {
  const module = JSON.stringify(resolve('src/cli/config-service.ts'));

  writeFileSync(
    join(workingDirectory, PROBE),
    `it('abre la config', async () => {
       const { withConfigService } = await import(${module});
       withConfigService((service) => service.getPath());
     });`,
  );

  // Con el mismo runner que corre este archivo. Sin la config tampoco llega su límite por test: va por flag.
  const args = process.versions.bun
    ? ['test', '--timeout=20000', `./${PROBE}`]
    : [resolve('node_modules/vitest/vitest.mjs'), 'run', '--globals', '--testTimeout=20000', PROBE];
  // Sin el entorno del runner de afuera (VITEST, ARCLI_CONFIG_DIR, cobertura), salvo lo que el sistema necesita.
  const { PATH, SystemRoot, TEMP, TMP, TMPDIR } = process.env;
  const result = spawnSync(process.execPath, args, {
    cwd: workingDirectory,
    encoding: 'utf8',
    env: {
      APPDATA: join(home, 'AppData', 'Roaming'),
      HOME: home,
      PATH,
      SystemRoot,
      TEMP,
      TMP,
      TMPDIR,
      USERPROFILE: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      ...(configDirectory === undefined ? {} : { ARCLI_CONFIG_DIR: configDirectory }),
    },
    timeout: 25_000,
  });

  return { output: `${result.stdout}${result.stderr}`, status: result.status };
}

it('sin el setup, con ARCLI_CONFIG_DIR, un test abre esa carpeta', () => {
  const directory = join(home, 'arcli');
  const { output, status } = runProbe(directory);

  expect(status, output).toBe(0);
  expect(existsSync(join(directory, 'config.json'))).toBe(true);
  assertUsualDirectoryUnused(home);
}, 30_000);

it('sin el setup ni ARCLI_CONFIG_DIR, un test que abre datos falla y no crea la carpeta de siempre', () => {
  const { output, status } = runProbe();

  assertUsualDirectoryUnused(home);
  expect(status, output).toBe(1);
  expect(output).toContain('ARCLI_CONFIG_DIR');
}, 30_000);
