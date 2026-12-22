import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { writeArcaPreload } from '../../../testing/arca-preload';
import { type ArcaServer, PROXY_VARIABLES, startArcaServer } from '../../../testing/arca-server';
import { databaseSnapshot } from '../../../testing/database-snapshot';
import { type CsvVoucher, issuedCsv } from '../../../testing/issued-csv';
import { localDataPathsFor } from '../../../testing/local-data-seed';
import { removeFolder } from '../../../testing/remove-folder';

/**
 * `arcli comprobantes importar` compilado, con procesos y una base de verdad, contra el ARCA falso: lo que se importa se
 * ve con otro comando, un corte no deja la mitad, dos a la vez no se pisan y un año de comprobantes entra en segundos.
 */
const CLI = resolve('dist/cli/index.js');
const CUIT = '20111111112';
const HANG_MS = 60_000;
const MANY = 2000;
/** Uno por uno, con su COMMIT al disco cada uno, tarda más que esto. */
const SECONDS_MS = 20_000;

let directory = '';
let server: ArcaServer;
let children: ChildProcess[] = [];

const file = (...parts: string[]): string => join(directory, ...parts);
const vouchersFile = () => localDataPathsFor(directory, CUIT).vouchersFile('produccion');
const rows = () => databaseSnapshot(vouchersFile())?.comprobantes ?? [];

/** Facturas C seguidas desde `from`, de $ 10 cada una. */
const invoices = (count: number, from = 1): CsvVoucher[] =>
  Array.from({ length: count }, (_, index) => ({
    cae: String(86_400_000_000_000 + from + index),
    numero: from + index,
    total: 1000,
  }));

function csv(name: string, vouchers: readonly CsvVoucher[]): string {
  writeFileSync(file(name), issuedCsv(vouchers));

  return file(name);
}

function launch(...args: readonly string[]) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ARCLI_CONFIG_DIR: directory,
    FORCE_COLOR: '0',
    HOME: directory,
    NO_UPDATE_NOTIFIER: '1',
    USERPROFILE: directory,
  };

  PROXY_VARIABLES.forEach((name) => delete env[name]);

  const child = spawn(process.execPath, ['--import', writeArcaPreload(directory, server), CLI, ...args], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const read = { stderr: '', stdout: '' };
  const timer = setTimeout(() => child.kill('SIGKILL'), HANG_MS);

  children.push(child);

  for (const name of ['stdout', 'stderr'] as const) {
    child[name].setEncoding('utf8').on('data', (chunk: string) => (read[name] += chunk));
  }

  const closed = once(child, 'close').then(([code]) => {
    clearTimeout(timer);
    expect(existsSync(file('red.txt')) ? readFileSync(file('red.txt'), 'utf8') : '').toBe('');

    return { code: code as number | null, ...read };
  });

  return { child, closed };
}

async function json<T>(...args: readonly string[]): Promise<T> {
  const { code, stderr, stdout } = await launch(...args, '--json').closed;

  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as T;
}

const importFile = (path: string) =>
  json<{ importado: boolean; iguales: number; nuevos: number }>('comprobantes', 'importar', path, '--confirmar');

beforeAll(() => {
  if (!existsSync(CLI)) {
    throw new Error('No está dist/cli/index.js: corré `bun run build` antes de `bun run test:e2e`.');
  }
});

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-importar-e2e-'));
  server = await startArcaServer({ redirect: false });
  // ARCA no dice de quién es: con --confirmar se importa igual.
  server.respond((operation) => (operation === 'FECompConsultar' ? { estado: 503 } : undefined));
  writeFileSync(file('cert.pem'), server.cert);
  writeFileSync(file('key.pem'), server.key, { mode: 0o600 });
  writeFileSync(
    file('config.json'),
    JSON.stringify({
      cert: { produccion: file('cert.pem') },
      copias: false,
      cuit: CUIT,
      entornoPorDefecto: 'produccion',
      key: { produccion: file('key.pem') },
    }),
  );
});

afterEach(async () => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await once(child, 'close');
    }
  }

  children = [];
  await server.stop();
  await removeFolder(directory);
});

describe('arcli comprobantes importar', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('lo importado lo ve otro proceso, y la segunda vez la base queda igual', async () => {
    const path = csv('emitidos.csv', [...invoices(3), { cae: '86499999999999', numero: 1, tipo: 13, total: 500 }]);

    expect(await importFile(path)).toMatchObject({ importado: true, nuevos: 4 });
    expect(await json('comprobantes', '--periodo', '10/2026')).toMatchObject({
      totales: [{ cantidad: 4, moneda: 'PES', total: 25 }],
    });

    const before = databaseSnapshot(vouchersFile());

    expect(await importFile(path)).toMatchObject({ iguales: 4, nuevos: 0 });
    expect(databaseSnapshot(vouchersFile())).toEqual(before);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails(`${MANY} comprobantes entran en segundos`, async () => {
    const path = csv('emitidos.csv', invoices(MANY));
    const start = performance.now();

    expect(await importFile(path)).toMatchObject({ nuevos: MANY });
    expect(performance.now() - start).toBeLessThan(SECONDS_MS);
    expect(rows()).toHaveLength(MANY);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si muere mientras guarda, quedan todos o ninguno, y volver a importar los completa', async () => {
    // Con la base ya creada, el `-journal` es el de la importación.
    await importFile(csv('primero.csv', invoices(1)));

    const path = csv('emitidos.csv', invoices(MANY));
    const { child, closed } = launch('comprobantes', 'importar', path, '--confirmar', '--json');

    while (child.exitCode === null && !existsSync(`${vouchersFile()}-journal`)) {
      await pause(1);
    }

    child.kill('SIGKILL');
    await closed;

    // Contar con una lectura de ARCLI: SQLite de solo lectura no deshace lo que quedó a medias.
    const { comprobantes } = await json<{ comprobantes: unknown[] }>('comprobantes', '--periodo', '10/2026');

    expect([1, MANY]).toContain(comprobantes.length);
    await importFile(path);
    expect(rows()).toHaveLength(MANY);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('dos a la vez con archivos que se pisan: cada comprobante queda una vez', async () => {
    const paths = [csv('enero.csv', invoices(300)), csv('febrero.csv', invoices(300, 151))];
    const results = await Promise.all(paths.map(importFile));

    expect(results.map(({ importado }) => importado)).toEqual([true, true]);
    expect(rows()).toHaveLength(450);
    expect(rows().filter(({ reemplazado_por }) => reemplazado_por !== null)).toEqual([]);
    // Los nuevos de cada uno son los que guardó, no los que creía antes de esperar la base.
    expect(results.reduce((sum, { nuevos }) => sum + nuevos, 0)).toBe(450);
  });
});
