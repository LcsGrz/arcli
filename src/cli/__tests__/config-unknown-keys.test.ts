import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONFIG_DEFAULTS } from '../../modules/config/config.schemas';
import { reportCliError } from '../error-output';
import { createProgram } from '../program';

/**
 * config.json con claves de una versión más nueva, por el comando real con una carpeta temporal. Mirar la config no
 * reescribe el archivo; cambiar otra clave conserva las desconocidas. Nada va a la red.
 */

/** Sana y completa, guardada sin sangría: si alguien la reescribe, cambian los bytes. */
const FROM_NEWER_VERSION = {
  ...CONFIG_DEFAULTS,
  claveNuevaDeLa29: { activa: true },
  cuit: '20123456786',
  emisor: { nuevoCampo: 'de la 2.9', razonSocial: 'Ana Ficticia' },
};

let directory = '';

const configPath = () => join(directory, 'config.json');
const bytes = () => readFileSync(configPath(), 'utf8');

async function run(...args: string[]): Promise<{ readonly exitCode: number; readonly stdout: string }> {
  let stdout = '';
  let exitCode = 0;
  const spies = [
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true),
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdout += String(chunk);

      return true;
    }),
  ];

  try {
    await createProgram().parseAsync(['node', 'arcli', ...args]);
  } catch (error) {
    exitCode = reportCliError(error, true);
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }

  return { exitCode, stdout };
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-claves-nuevas-'));
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  writeFileSync(configPath(), JSON.stringify(FROM_NEWER_VERSION));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
  rmSync(directory, { force: true, recursive: true });
});

describe('config.json con claves que esta versión no conoce', () => {
  it('`arcli config` deja el archivo igual byte a byte', async () => {
    const before = bytes();

    expect((await run('config')).exitCode).toBe(0);
    expect(bytes()).toBe(before);
  });

  it('`arcli config establecer` de otra clave conserva las desconocidas', async () => {
    expect((await run('config', 'establecer', 'moneda', 'usd')).exitCode).toBe(0);

    expect(JSON.parse(bytes())).toMatchObject({
      claveNuevaDeLa29: { activa: true },
      emisor: { nuevoCampo: 'de la 2.9', razonSocial: 'Ana Ficticia' },
      monedaPorDefecto: 'USD',
    });
  });

  it('`arcli config --json` no las muestra', async () => {
    const result = await run('config', '--json');

    expect(result.exitCode).toBe(0);

    const json = JSON.parse(result.stdout) as Record<string, unknown>;

    expect(json).not.toHaveProperty('claveNuevaDeLa29');
    expect(JSON.stringify(json)).not.toContain('nuevoCampo');
    expect(json).toMatchObject({ cuit: '20123456786' });
  });

  it('`arcli config establecer` conserva las desconocidas de cada cuenta y `--json` no las muestra', async () => {
    const cuentas = [
      { banco: 'Macro', cbu: '0110599520000012345678', nombre: 'macro' },
      { banco: 'Nación', cbu: '0170099220000067797370', nombre: 'nacion' },
    ];

    writeFileSync(configPath(), JSON.stringify({ ...FROM_NEWER_VERSION, cbu: cuentas[0]?.cbu, cuentas }));

    expect((await run('config', 'establecer', 'moneda', 'usd')).exitCode).toBe(0);
    expect(JSON.parse(bytes())).toMatchObject({ cuentas, monedaPorDefecto: 'USD' });
    expect((await run('config', '--json')).stdout).not.toContain('banco');
  });
});
