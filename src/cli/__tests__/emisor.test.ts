import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addIssuer } from '../../modules/config/add-issuer';
import { openConfigFiles } from '../../services/files/config-files';
import { issuerEnvironment, selectIssuer, withConfigService } from '../config-service';
import { reportCliError, shouldPrintErrorAsJson } from '../error-output';
import { takeLeadingIssuer } from '../issuer-option';
import { createProgram } from '../program';

/** `--emisor` y `ARCLI_EMISOR` por los comandos reales, con una carpeta temporal. Nada va a la red. */

const ANA = '20111111112';
const ESTUDIO = '30709965812';

let directory = '';

const rootPath = () => join(directory, 'config.json');
const configOf = (cuit: string) =>
  JSON.parse(readFileSync(join(directory, 'datos', cuit, 'config.json'), 'utf8')) as Record<string, unknown>;

interface Run {
  readonly code: number;
  readonly stderr: string;
  readonly stdout: string;
}

/** Como `index.ts`: saca el `--emisor` de adelante y, si falla, decide el formato del error. */
async function run(...args: string[]): Promise<Run> {
  const output = { stderr: '', stdout: '' };
  const spies = (['stderr', 'stdout'] as const).map((name) =>
    vi.spyOn(process[name], 'write').mockImplementation((chunk) => {
      output[name] += String(chunk);

      return true;
    }),
  );
  const argv = takeLeadingIssuer(['node', 'arcli', ...args]);
  let code = 0;

  try {
    await createProgram().parseAsync(argv);
  } catch (error) {
    code = reportCliError(error, shouldPrintErrorAsJson(argv));
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }

  return { code, ...output };
}

const cuitOf = async (...args: string[]) => {
  const { stderr, stdout } = await run(...args, '--json');

  expect(stderr).toBe('');

  return (JSON.parse(stdout) as { cuit: string }).cuit;
};

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-emisor-'));
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  writeFileSync(rootPath(), JSON.stringify({ cuit: ANA, puntoVentaPorDefecto: 3 }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  selectIssuer(undefined);
  process.exitCode = 0;
  rmSync(directory, { force: true, recursive: true });
});

describe('con varios CUIT', () => {
  beforeEach(() => addIssuer(openConfigFiles(directory), { alias: 'estudio', cuit: ESTUDIO }));

  it('sin elegir, el que está en uso; con el flag, por alias o CUIT, antes o después del comando', async () => {
    expect(await cuitOf('config')).toBe(ANA);
    expect(await cuitOf('config', '--emisor', 'Estudio')).toBe(ESTUDIO);
    expect(await cuitOf('config', '--emisor=30-70996581-2')).toBe(ESTUDIO);
    expect(await cuitOf('--emisor', 'estudio', 'config')).toBe(ESTUDIO);
    expect(await cuitOf('config')).toBe(ANA);
  });

  it('ARCLI_EMISOR elige y el flag le gana; vacía, es como si no estuviera', async () => {
    vi.stubEnv('ARCLI_EMISOR', 'estudio');
    expect(await cuitOf('config')).toBe(ESTUDIO);
    expect(await cuitOf('config', '--emisor', ANA)).toBe(ANA);

    vi.stubEnv('ARCLI_EMISOR', ' ');
    expect(await cuitOf('config')).toBe(ANA);
  });

  it('`config establecer`, `eliminar` y `ruta` son los del elegido, y el tema es de todos', async () => {
    await run('config', 'establecer', 'puntoVenta', '8', '--emisor', 'estudio');
    await run('config', 'establecer', 'tema', 'dracula', '--emisor', 'estudio');

    expect(configOf(ESTUDIO)).toMatchObject({ puntoVentaPorDefecto: 8 });
    expect(configOf(ESTUDIO)).not.toHaveProperty('tema');
    expect(configOf(ANA)).toMatchObject({ puntoVentaPorDefecto: 3 });
    expect(JSON.parse(readFileSync(rootPath(), 'utf8'))).toMatchObject({ emisorEnUso: ANA, tema: 'dracula' });

    await run('config', 'eliminar', 'puntoVenta', '--emisor', 'estudio');
    expect(configOf(ESTUDIO)).not.toHaveProperty('puntoVentaPorDefecto');
    expect(configOf(ANA)).toMatchObject({ puntoVentaPorDefecto: 3 });

    const { stdout } = await run('config', 'ruta', '--emisor', 'estudio');
    expect(stdout.trim()).toBe(join(directory, 'datos', ESTUDIO, 'config.json'));
  });

  it.each([['otro'], ['20333333334'], ['']])('"%s" no existe: error de entrada que dice cuáles hay', async (ref) => {
    const { code, stderr, stdout } = await run('config', '--json', '--emisor', ref);

    expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
    expect(JSON.parse(stderr)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      sugerencia: expect.stringContaining('Los configurados son 20-11111111-2, estudio (30-70996581-2).'),
    });
  });

  it('con `json` en la config, ese error también sale en JSON', async () => {
    await run('config', 'establecer', 'json', 'si');

    const { stderr } = await run('config', '--emisor', 'otro');

    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
  });

  it('en `constatar`, `--emisor` sigue siendo el del comprobante y el propio se elige aparte', async () => {
    // Sin certificado no llega a ARCA: el error dice de quién es la config que usó.
    const check = ['constatar', 'fb', '3-1', '--emisor', '20333333334', '-f', '1/11/2026', '-m', '1'];
    const args = [...check, '--cae', '76463926585341', '--json'];

    expect((await run(...args)).stderr).toMatch(/certificado/);
    expect((await run('--emisor', 'otro', ...args)).stderr).toMatch(/No tenés configurado el emisor \\"otro\\"/);
    vi.stubEnv('ARCLI_EMISOR', 'otro');
    expect((await run(...args)).stderr).toMatch(/No tenés configurado el emisor \\"otro\\"/);
  });

  it('los comandos de `arcli mcp` usan el CUIT con el que empezó, aunque después cambie el que está en uso', () => {
    selectIssuer(undefined);
    expect(issuerEnvironment()).toEqual({ ARCLI_EMISOR: ANA });

    openConfigFiles(directory).root.update((saved) => ({ ...saved, emisorEnUso: ESTUDIO }));
    expect(issuerEnvironment()).toEqual({ ARCLI_EMISOR: ANA });

    // Uno que no existe llega igual: el comando falla en vez de usar otro.
    selectIssuer('otro');
    expect(issuerEnvironment()).toEqual({ ARCLI_EMISOR: 'otro' });
  });
});

describe('con un solo CUIT', () => {
  it('no crea ni cambia ningún archivo', async () => {
    await run('config');
    const bytes = readFileSync(rootPath(), 'utf8');

    await run('config', '--emisor', ANA);
    await run('config', 'revisar', '--json');

    expect(readFileSync(rootPath(), 'utf8')).toBe(bytes);
    expect(existsSync(join(directory, 'datos'))).toBe(false);
    expect(readdirSync(directory).filter((name) => name.endsWith('.json'))).toEqual(['config.json']);
    selectIssuer(undefined);
    expect(issuerEnvironment()).toEqual({});
  });

  it('el propio vale y otro es un error', async () => {
    expect(await cuitOf('config', '--emisor', '20-11111111-2')).toBe(ANA);

    const { code, stderr } = await run('config', '--json', '--emisor', ESTUDIO);

    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({
      sugerencia: expect.stringContaining('El configurado es 20-11111111-2.'),
    });
  });

  it('sin ningún CUIT, dice cómo cargarlo', async () => {
    writeFileSync(rootPath(), '{}');

    const { stderr } = await run('config', '--json', '--emisor', ANA);

    expect(JSON.parse(stderr)).toMatchObject({ sugerencia: expect.stringContaining('config establecer cuit') });
    selectIssuer(undefined);
    expect(withConfigService((service) => service.getConfig().cuit)).toBeUndefined();
  });
});

describe('takeLeadingIssuer', () => {
  it.each([
    [
      ['--testing', '--emisor', 'x', 'fa', '1'],
      ['--testing', 'fa', '1'],
    ],
    [['--emisor=x', '--produccion'], ['--produccion']],
    [
      ['constatar', '--emisor', '20333333334'],
      ['constatar', '--emisor', '20333333334'],
    ],
    [['--emisor'], ['--emisor']],
    [[], []],
  ])('%j', (args, expected) => {
    expect(takeLeadingIssuer(['node', 'arcli', ...args])).toEqual(['node', 'arcli', ...expected]);
    takeLeadingIssuer([]);
  });
});
