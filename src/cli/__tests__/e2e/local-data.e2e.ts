import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  addMigrationCopy,
  COPY_26,
  COPY_27,
  CUIT,
  hashOf,
  localDataPaths,
  MIGRATION_COPY_25,
  seedClients,
  seedVouchers,
  setAsideIn,
  voucherCount,
} from '../local-data-seed.fixture';

/**
 * DATOS-1 (diseño de LIBRO-1 PR 4, "Tests y PRs"): `arcli datos`, `datos copias` y `datos restaurar` con el `arcli`
 * compilado, sobre bases de SQLite de verdad armadas con los adaptadores (local-data-seed.fixture.ts). Sin red ni
 * ARCA: estos comandos solo miran los archivos de esta computadora. Corre también en Windows.
 */
const CLI = resolve('dist/cli/index.js');

let directory = '';

const paths = () => localDataPaths(directory);

interface Result {
  readonly code: number | null;
  readonly stderr: string;
  readonly stdout: string;
}

function run(...args: readonly string[]): Result {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ARCLI_CONFIG_DIR: directory,
    FORCE_COLOR: '0',
    HOME: directory,
    NO_UPDATE_NOTIFIER: '1',
    USERPROFILE: directory,
  };
  const result = spawnSync(process.execPath, ['--no-warnings', CLI, ...args], {
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });

  return { code: result.status, stderr: result.stderr, stdout: result.stdout };
}

/** El JSON de stdout, con exit 0. */
function json<T>(result: Result): T {
  expect(result.code, result.stderr).toBe(0);

  return JSON.parse(result.stdout) as T;
}

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-e2e-datos-'));
  expect(run('config', 'establecer', 'cuit', CUIT).code).toBe(0);
  await seedVouchers(directory, 'testing');
  await seedVouchers(directory, 'produccion');
  await seedClients(directory);
});

afterEach(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe('arcli datos con el CLI compilado (DATOS-1)', () => {
  it('datos copias --json: las del entorno, de la más nueva a la más vieja, con su tipo', () => {
    addMigrationCopy(directory);

    const listed = json<{ base: string; copias: Array<{ nombre: string; tipo: string }>; entorno: string }>(
      run('datos', 'copias', '--testing', '--json'),
    );

    expect(listed.base).toBe('comprobantes');
    expect(listed.entorno).toBe('testing');
    expect(listed.copias.map(({ nombre, tipo }) => [nombre, tipo])).toEqual([
      [COPY_27, 'diaria'],
      [COPY_26, 'diaria'],
      [MIGRATION_COPY_25, 'antes-de-migrar'],
    ]);
  });

  it('datos restaurar ultima --testing --reemplazar --json: aparta la actual y producción queda igual', () => {
    const before = hashOf(paths().vouchersFile('testing'));
    const production = hashOf(paths().vouchersFile('produccion'));
    const productionFolder = readdirSync(dirname(paths().vouchersFile('produccion'))).sort();

    const restored = json<Record<string, unknown>>(
      run('datos', 'restaurar', 'ultima', '--testing', '--reemplazar', '--json'),
    );
    const [aside = ''] = setAsideIn(dirname(paths().vouchersFile('testing')));

    expect(restored).toMatchObject({ base: 'comprobantes', entorno: 'testing', guardadosDespues: 1 });
    expect(String(restored.restauradaDesde)).toContain(COPY_27);
    expect(aside).toMatch(/^comprobantes\.reemplazada-/);
    expect(hashOf(join(dirname(paths().vouchersFile('testing')), aside))).toBe(before);
    expect(voucherCount(paths().vouchersFile('testing'))).toBe(3);
    expect(hashOf(paths().vouchersFile('produccion'))).toBe(production);
    expect(readdirSync(dirname(paths().vouchersFile('produccion'))).sort()).toEqual(productionFolder);
  });

  it('restaurar una copia dañada: LOCAL_DATA_ERROR danada y no toca nada', () => {
    truncateSync(paths().voucherCopy(COPY_26), 100);

    const before = hashOf(paths().vouchersFile('testing'));
    const result = run('datos', 'restaurar', COPY_26, '--testing', '--reemplazar', '--json');

    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({ codigo: 'LOCAL_DATA_ERROR', detalles: { motivo: 'danada' } });
    expect(hashOf(paths().vouchersFile('testing'))).toBe(before);
    expect(setAsideIn(dirname(paths().vouchersFile('testing')))).toEqual([]);
  });

  it('datos --json con una base dañada de verdad: sale con problema danada y exit 0', () => {
    truncateSync(paths().vouchersFile('testing'), 100);

    const { bases } = json<{
      bases: Array<{ base: string; entorno: string | null; problema: string | null; registros: number | null }>;
    }>(run('datos', '--json'));

    expect(bases.map(({ base, entorno, problema, registros }) => ({ base, entorno, problema, registros }))).toEqual([
      { base: 'comprobantes', entorno: 'produccion', problema: null, registros: 4 },
      { base: 'comprobantes', entorno: 'testing', problema: 'danada', registros: null },
      { base: 'clientes', entorno: null, problema: null, registros: 2 },
    ]);
  });
});
