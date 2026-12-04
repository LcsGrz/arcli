import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * CLIENTES-1 PR 2: `arcli clientes` con el `arcli` compilado, sobre clientes.db de verdad en una carpeta temporal. Sin
 * red ni ARCA: `--sin-padron` o un DNI, y en testing el padrón no se consulta. Todos los datos son ficticios.
 */
const CLI = resolve('dist/cli/index.js');

/** El CUIT emisor y el del cliente, ficticios y con dígito verificador válido. */
const CUIT = '20111111112';
const CLIENT_CUIT = '30712222227';

let directory = '';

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

function json<T>(result: Result): T {
  expect(result.code, result.stderr).toBe(0);

  return JSON.parse(result.stdout) as T;
}

const clientsFile = () => join(directory, 'datos', CUIT, 'clientes.db');

interface Cliente {
  readonly alias: string | null;
  readonly avisos?: readonly string[];
  readonly emails: readonly string[];
  readonly id: string;
  readonly nombre: string | null;
  readonly ultimosComprobantes?: readonly unknown[];
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-e2e-clientes-'));
  expect(run('config', 'establecer', 'cuit', CUIT).code).toBe(0);
});

afterEach(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe('arcli clientes con el CLI compilado (CLIENTES-1)', () => {
  it('agregar, listar, ver, editar y eliminar --confirmar, con --json', () => {
    const added = json<Cliente>(
      run(
        'clientes',
        'agregar',
        '--cuit',
        CLIENT_CUIT,
        '--nombre',
        'ACME S.A.',
        '--alias',
        'acme',
        '--sin-padron',
        '--json',
      ),
    );

    expect(added).toMatchObject({ alias: 'acme', avisos: [], nombre: 'ACME S.A.' });
    expect(existsSync(clientsFile())).toBe(true);

    expect(json<{ clientes: Cliente[] }>(run('clientes', '--json')).clientes.map(({ id }) => id)).toEqual([added.id]);
    expect(json<{ clientes: Cliente[] }>(run('clientes', 'acm', '--json')).clientes).toHaveLength(1);
    expect(json<Cliente>(run('clientes', 'ver', '30-71222222-7', '--json'))).toMatchObject({
      id: added.id,
      ultimosComprobantes: [],
    });

    const edited = json<Cliente>(run('clientes', 'editar', 'acme', '--email', 'compras@example.com', '--json'));

    expect(edited.emails).toEqual(['compras@example.com']);

    expect(json(run('clientes', 'eliminar', 'acme', '--confirmar', '--json'))).toEqual({
      avisos: [],
      eliminado: { alias: 'acme', id: added.id, nombre: 'ACME S.A.' },
    });
    expect(json<{ clientes: Cliente[] }>(run('clientes', '--json')).clientes).toEqual([]);
  });

  it('en texto, sin terminal: la ficha al agregar y eliminar pide --confirmar', () => {
    const added = run('clientes', 'agregar', '--dni', '30123456', '--nombre', 'Juan Pérez');

    expect(added.code, added.stderr).toBe(0);
    expect(added.stdout).toContain('JUAN PÉREZ');

    const removal = run('clientes', 'eliminar', '30123456');

    expect(removal.code).toBe(1);
    expect(removal.stderr).toContain('--confirmar');
  });

  it('con clientes.db dañada: LOCAL_DATA_ERROR con cómo volver a una copia de clientes', () => {
    json(run('clientes', 'agregar', '--dni', '30123456', '--nombre', 'Juan Pérez', '--json'));
    truncateSync(clientsFile(), 100);

    const result = run('clientes', '--json');

    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      detalles: { motivo: 'danada' },
      sugerencia: expect.stringContaining('arcli datos restaurar ultima --clientes'),
    });
  });

  // Sin permisos de escritura: en Windows no aplica `chmod`, y root escribe igual.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'con la carpeta de datos de solo lectura: LOCAL_DATA_ERROR y no guarda',
    () => {
      json(run('clientes', 'agregar', '--dni', '30123456', '--nombre', 'Juan Pérez', '--json'));

      const folder = dirname(clientsFile());

      chmodSync(folder, 0o500);
      chmodSync(clientsFile(), 0o400);

      try {
        const result = run('clientes', 'agregar', '--dni', '30123457', '--nombre', 'Ana Gómez', '--json');

        expect(result.code).toBe(1);
        expect(JSON.parse(result.stderr)).toMatchObject({ codigo: 'LOCAL_DATA_ERROR' });
      } finally {
        chmodSync(folder, 0o700);
        chmodSync(clientsFile(), 0o600);
      }

      expect(json<{ clientes: Cliente[] }>(run('clientes', '--json')).clientes).toHaveLength(1);
    },
  );
});
