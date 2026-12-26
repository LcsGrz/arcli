import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { clientCount, voucherCount } from '../../cli/__tests__/local-data-seed.fixture';
import { clientCountryName } from '../../modules/clients/client-country';
import { addIssuer } from '../../modules/config/add-issuer';
import { openSqliteClientStore, openSqliteVoucherRecordStore } from '../../services/data';
import { openConfigFiles } from '../../services/files/config-files';
import { localDataPathsFor, movableClock, SEED_VERSION } from '../local-data-seed';

/**
 * TEST-26: `bun run datos:ejemplo` (scripts/dev/datos-ejemplo.ts) sobre una carpeta temporal, como lo corre quien
 * desarrolla. Vive acá y no al lado del script porque fuera de src/ solo src/cli/data-directory.ts nombra ARCLI_CONFIG_DIR.
 */

const SCRIPT = fileURLToPath(new URL('../../../scripts/dev/datos-ejemplo.ts', import.meta.url));
const CLI = fileURLToPath(new URL('../../cli/index.ts', import.meta.url));
/** CUIT de prueba (ficticio, con dígito verificador válido). */
const CUIT = '20111111112';
const folders: string[] = [];

function dataFolder(config?: Record<string, unknown>): string {
  const folder = mkdtempSync(join(tmpdir(), 'arcli-datos-ejemplo-'));

  folders.push(folder);
  if (config) writeFileSync(join(folder, 'config.json'), JSON.stringify(config));

  return folder;
}

// Los scripts corren con Node, como en el CI y en la máquina de quien los usa. Con `bun test`, process.execPath es
// bun, que en Windows no corre estos scripts igual (`--import tsx`, el npm que viene con Node).
const NODE = process.versions.bun ? 'node' : process.execPath;

function run(folder: string, args: readonly string[]) {
  const result = spawnSync(NODE, ['--import', import.meta.resolve('tsx'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, ARCLI_CONFIG_DIR: folder },
  });

  return { code: result.status, stderr: result.stderr, stdout: result.stdout };
}

const seed = (folder: string) => run(folder, [SCRIPT]);

let shared: { readonly folder: string; readonly result: ReturnType<typeof seed> } | undefined;

/**
 * Una carpeta ya sembrada y lo que contestó el script: la siembra el primer test que la pide y la usan los demás, que
 * solo la leen o vuelven a sembrar (que no cambia nada). Sembrar es lo que más tarda.
 */
function seededFolder() {
  if (!shared) {
    const folder = mkdtempSync(join(tmpdir(), 'arcli-datos-ejemplo-'));

    writeFileSync(join(folder, 'config.json'), JSON.stringify({ cuit: CUIT }));
    shared = { folder, result: seed(folder) };
  }

  return shared;
}

/** Lo que lista `arcli datos copias`: nombre y tipo, de la más nueva a la más vieja. */
function listedCopies(folder: string, flag: '--clientes' | '--testing') {
  const listed = run(folder, [CLI, 'datos', 'copias', flag, '--json']);
  const { copias } = JSON.parse(listed.stdout) as { copias: { nombre: string; tipo: string }[] };

  return copias.map(({ nombre, tipo }) => [nombre, tipo]);
}

const options = (dataDirectory: string) => ({
  clock: movableClock(),
  cuit: CUIT,
  dataDirectory,
  version: SEED_VERSION,
});

async function clients(folder: string) {
  const list = await openSqliteClientStore(options(folder)).list();

  return list.map((client) => ({
    alias: client.alias,
    lastUsedAt: client.lastUsedAt,
    nombre: client.nombre,
    numeroDocumento: client.numeroDocumento,
    pais: client.pais,
    paisNombre: clientCountryName(client),
  }));
}

async function vouchers(folder: string) {
  const store = openSqliteVoucherRecordStore({ ...options(folder), environment: 'testing' });
  const numbers = [
    [1, 2, 1],
    [1, 2, 2],
    [6, 2, 1],
    [11, 2, 1],
    [19, 4, 1],
    [3, 2, 1],
  ] as const;
  const found = await Promise.all(
    numbers.map(([tipo, puntoVenta, numero]) => store.findByNumber({ numero, puntoVenta, tipo })),
  );

  return found.map((record) => record && [record.tipo, record.receptorNumeroDocumento ?? record.receptorCuitPais]);
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { force: true, recursive: true });
});

afterAll(() => {
  if (shared) rmSync(shared.folder, { force: true, recursive: true });
});

describe('bun run datos:ejemplo', () => {
  it('siembra clientes t- y comprobantes de testing a su documento, con copias, y nunca producción', async () => {
    const { folder, result: run } = seededFolder();
    const paths = localDataPathsFor(folder, CUIT);

    expect(run.stderr).toBe('');
    expect(run.code).toBe(0);
    expect(run.stdout).toContain(`CUIT ${CUIT} en ${paths.cuitFolder}`);
    expect(run.stdout).toContain('Clientes nuevos: t-acme, t-juan, t-mono, t-us');
    expect(run.stdout).toContain('Comprobantes de testing nuevos: 6; ya estaban: 0');

    expect(await clients(folder)).toEqual([
      {
        alias: 't-acme',
        lastUsedAt: '2026-11-28T16:00:00.000Z',
        nombre: 't-ACME S.A.',
        numeroDocumento: '30711111111',
        pais: undefined,
        paisNombre: undefined,
      },
      {
        alias: 't-us',
        lastUsedAt: '2026-11-28T15:00:00.000Z',
        nombre: 't-Acme Inc.',
        numeroDocumento: undefined,
        pais: 212,
        paisNombre: 'ESTADOS UNIDOS',
      },
      {
        alias: 't-juan',
        lastUsedAt: '2026-11-27T16:00:00.000Z',
        nombre: 't-Juan Pérez',
        numeroDocumento: '12345678',
        pais: undefined,
        paisNombre: undefined,
      },
      {
        alias: 't-mono',
        lastUsedAt: '2026-11-27T15:00:00.000Z',
        nombre: 't-Laura Fernández',
        numeroDocumento: '27222222228',
        pais: undefined,
        paisNombre: undefined,
      },
    ]);
    // A, B, C, E y una nota, cada una al documento de un cliente t-.
    expect(await vouchers(folder)).toEqual([
      [1, '30711111111'],
      [1, '27222222228'],
      [6, '12345678'],
      [11, '12345678'],
      [19, '55000002126'],
      [3, '30711111111'],
    ]);
    expect(readdirSync(join(paths.cuitFolder, 'testing', 'copias')).sort()).toEqual([
      'comprobantes-2026-11-25-120000-antes-de-1001.db',
      'comprobantes-2026-11-26-120000.db',
      'comprobantes-2026-11-27-120000.db',
      'comprobantes-2026-11-28-120000.db',
    ]);
    expect(existsSync(join(paths.cuitFolder, 'produccion'))).toBe(false);
  }, 30_000);

  it('con varios CUIT, siembra para el que está en uso', () => {
    const folder = dataFolder({ cuit: CUIT });

    addIssuer(openConfigFiles(folder), { cuit: '30709965812' });

    const result = seed(folder);

    expect({ code: result.code, stderr: result.stderr }).toEqual({ code: 0, stderr: '' });
    expect(result.stdout).toContain(`Datos de ejemplo para el CUIT ${CUIT} `);
  }, 30_000);

  it('deja copias de comprobantes y de clientes que `arcli datos copias` lista, cada una con menos que la siguiente', () => {
    const { folder, result } = seededFolder();
    const { clientCopy, voucherCopy } = localDataPathsFor(folder, CUIT);

    expect(result.stdout).toContain(
      '- Copias de clientes: clientes-2026-11-28-120000.db, clientes-2026-11-27-110000.db, clientes-2026-11-26-120000.db, clientes-2026-11-25-120000.db',
    );
    expect(listedCopies(folder, '--testing')).toEqual([
      ['comprobantes-2026-11-28-120000.db', 'diaria'],
      ['comprobantes-2026-11-27-120000.db', 'diaria'],
      ['comprobantes-2026-11-26-120000.db', 'diaria'],
      ['comprobantes-2026-11-25-120000-antes-de-1001.db', 'antes-de-migrar'],
    ]);
    expect(listedCopies(folder, '--clientes')).toEqual([
      ['clientes-2026-11-28-120000.db', 'diaria'],
      ['clientes-2026-11-27-110000.db', 'diaria'],
      ['clientes-2026-11-26-120000.db', 'diaria'],
      ['clientes-2026-11-25-120000.db', 'diaria'],
    ]);
    // Restaurar una muestra lo guardado después: cada copia tiene menos que la siguiente y que la base.
    expect(
      [
        'comprobantes-2026-11-25-120000-antes-de-1001.db',
        'comprobantes-2026-11-26-120000.db',
        'comprobantes-2026-11-27-120000.db',
        'comprobantes-2026-11-28-120000.db',
      ].map((name) => voucherCount(voucherCopy(name))),
    ).toEqual([1, 1, 3, 5]);
    expect(voucherCount(localDataPathsFor(folder, CUIT).vouchersFile())).toBe(6);
    expect(
      [
        'clientes-2026-11-25-120000.db',
        'clientes-2026-11-26-120000.db',
        'clientes-2026-11-27-110000.db',
        'clientes-2026-11-28-120000.db',
      ].map((name) => clientCount(clientCopy(name))),
    ).toEqual([1, 2, 4, 4]);
  }, 60_000);

  it('la segunda vez no duplica nada y dice que ya estaban', async () => {
    const { folder, result } = seededFolder();
    const paths = localDataPathsFor(folder, CUIT);

    expect(result.code).toBe(0);
    const clientsBefore = await clients(folder);
    const copiesBefore = readdirSync(join(paths.cuitFolder, 'testing', 'copias')).sort();
    const again = seed(folder);

    expect(again.code).toBe(0);
    expect(again.stdout).toContain('Clientes nuevos: ninguno');
    expect(again.stdout).toContain('Clientes que ya estaban: t-acme, t-juan, t-mono, t-us');
    expect(again.stdout).toContain('Comprobantes de testing nuevos: 0; ya estaban: 6');
    expect(again.stdout).toContain('Ya estaban todos: no se sembró nada.');
    expect(await clients(folder)).toEqual(clientsBefore);
    expect(readdirSync(join(paths.cuitFolder, 'testing', 'copias')).sort()).toEqual(copiesBefore);
    expect(existsSync(join(paths.cuitFolder, 'produccion'))).toBe(false);
  }, 30_000);

  it('sin CUIT en la config, falla con un error claro y no crea nada', () => {
    const folder = dataFolder({});
    const run = seed(folder);

    expect(run.code).toBe(1);
    expect(run.stderr).toContain('La config no tiene CUIT.');
    expect(run.stderr).toContain('config establecer cuit');
    expect(existsSync(join(folder, 'datos'))).toBe(false);
  }, 30_000);

  it('con un CUIT inválido en la config, dice por qué', () => {
    const run = seed(dataFolder({ cuit: '20111111113' }));

    expect(run.code).toBe(1);
    expect(run.stderr).toContain('El CUIT de la config no es válido: el dígito verificador no coincide');
  }, 30_000);
});
