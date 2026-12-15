import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync, statSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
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

/**
 * Otro proceso que abre la base con BEGIN EXCLUSIVE (nadie más la lee ni la escribe; en Windows, tampoco la mueve) y no
 * la suelta hasta que lo matan. SQLite directo, sin pasar por ARCLI.
 */
const HOLDER = [
  "const { DatabaseSync } = require('node:sqlite');",
  'const database = new DatabaseSync(process.argv[1]);',
  "database.exec('BEGIN EXCLUSIVE');",
  "process.stdout.write('tomada\\n');",
  'setInterval(() => {}, 60_000);',
].join('\n');

let holder: { closed: Promise<unknown>; process: ChildProcess } | undefined;

async function holdExclusive(file: string): Promise<void> {
  const child = spawn(process.execPath, ['--no-warnings', '-e', HOLDER, file], { stdio: ['ignore', 'pipe', 'pipe'] });
  const output = { stderr: '', stdout: '' };

  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output.stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (output.stderr += chunk));
  holder = { closed: once(child, 'close'), process: child };

  for (const deadline = Date.now() + 30_000; !output.stdout.includes('tomada'); await pause(5)) {
    if (child.exitCode !== null || Date.now() > deadline) {
      throw new Error(`El otro proceso no tomó la base: ${output.stderr.slice(-800)}`);
    }
  }
}

async function release(): Promise<void> {
  if (holder === undefined) return;

  if (holder.process.exitCode === null && holder.process.signalCode === null) holder.process.kill('SIGKILL');
  await holder.closed;
  holder = undefined;
}

/** Cada archivo de la carpeta (y sus subcarpetas, como `copias`) con su hash: cambia si algo se escribe, mueve o crea. */
function snapshot(folder: string, root = folder): Record<string, string> {
  return Object.fromEntries(
    readdirSync(folder).flatMap((name) => {
      const path = join(folder, name);

      return statSync(path).isDirectory()
        ? Object.entries(snapshot(path, root))
        : [[relative(root, path).split('\\').join('/'), hashOf(path)]];
    }),
  );
}

afterEach(async () => {
  await release();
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

  // La espera de la base es síncrona dentro de SQLite: solo un proceso real la arma (en Windows, además, la base abierta
  // por otro no se puede mover). Restaurar no aparta nada ni deja temporales: la base y las copias quedan iguales.
  it('restaurar con la base tomada por otro proceso: LOCAL_DATA_ERROR base-tomada y no toca nada', async () => {
    const testingFolder = dirname(paths().vouchersFile('testing'));
    const before = snapshot(testingFolder);

    expect(Object.keys(before)).toEqual(expect.arrayContaining(['comprobantes.db', `copias/${COPY_27}`]));

    await holdExclusive(paths().vouchersFile('testing'));

    const result = run('datos', 'restaurar', 'ultima', '--testing', '--reemplazar', '--json');

    await release();

    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      detalles: { motivo: 'base-tomada' },
    });
    expect(result.code).toBe(1);
    expect(snapshot(testingFolder)).toEqual(before);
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
