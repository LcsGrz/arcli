import type { Command } from 'commander';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBUG_PREFIX, setDebugOutput } from '../../lib/debug/debug-log';
import { withIssuerFlag } from '../../lib/shell/issuer-flag';
import { addIssuer } from '../../modules/config/add-issuer';
import { openConfigFiles } from '../../services/files/config-files';
import { issuerEnvironment, selectIssuer, withConfigService, withOwnIssuer } from '../config-service';
import { startDebug } from '../debug';
import { reportCliError, shouldPrintErrorAsJson } from '../error-output';
import { isIssuerOption, takeLeadingIssuer } from '../issuer-option';
import { createProgram } from '../program';

import { commandVariants } from './required-arguments.fixture';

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

/** Los que no trabajan con la config de un CUIT. */
const WITHOUT_ISSUER = new Set([
  'acceso-directo',
  'completado',
  'ejemplos',
  'emisores',
  'planilla',
  // Una sola tarea para todos.
  'programadas activar',
  'programadas desactivar',
  'storybook',
  'temas',
]);
/** Cortan antes de abrir la config en un test: dos piden una terminal y el otro se queda atendiendo. */
const NOT_RUN = new Set(['email configurar', 'interactivo', 'mcp']);

/** Cada comando que hace algo, también los subcomandos, con lo obligatorio. */
function runnableCommands(parent: Command = createProgram(), parentPath: readonly string[] = []): string[][] {
  return parent.commands.flatMap((command) => {
    // Internos: los corre ARCLI, no una persona.
    if (command.name().startsWith('__')) return [];

    const path = [...parentPath, command.name()];
    const name = path.join(' ');

    if (WITHOUT_ISSUER.has(name) || NOT_RUN.has(name)) return [];

    // `config agregar`, `certificado` y `fce` solo agrupan.
    const groups =
      command.commands.length > 0 && command.registeredArguments.length === 0 && command.options.every(isIssuerOption);

    return [
      ...(groups ? [] : commandVariants(command, name).map((args) => [...path, ...args])),
      ...runnableCommands(command, path),
    ];
  });
}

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

  it.each(runnableCommands().map((args) => [args.join(' '), args] as const))(
    '`arcli %s` acepta --emisor y trabaja con ese',
    async (_name, args) => {
      // Uno que no existe: si el comando lo ignora o lo rechaza por otra cosa, el error es otro.
      const issuer = ['--emisor', 'otro'];
      const { stderr } = await run(
        ...(args[0] === 'constatar' ? [...issuer, ...args] : [...args, ...issuer]),
        '--json',
      );

      expect(JSON.parse(stderr)).toMatchObject({ error: 'No tenés configurado el emisor "otro".' });
    },
  );

  it.each(runnableCommands().map((args) => [args.join(' '), args] as const))(
    '`arcli %s` para copiar, con su --emisor, trabaja con ese',
    async (_name, [name = '', ...args]) => {
      const { stderr } = await run(...withIssuerFlag(`arcli ${name}`, 'otro').split(' ').slice(1), ...args, '--json');

      expect(JSON.parse(stderr)).toMatchObject({ error: 'No tenés configurado el emisor "otro".' });
    },
  );

  it('con --debug, en cualquier orden, el entorno es el del elegido y no se ve su alias ni su CUIT', async () => {
    await run('config', 'establecer', 'entorno', 'produccion', '--emisor', 'estudio');

    for (const args of [
      ['--emisor', 'estudio', '--debug', 'config'],
      ['--debug', '--emisor', 'estudio', 'config'],
      ['config', '--emisor', 'estudio', '--debug'],
      ['config', '--emisor', ESTUDIO, '--debug'],
      ['config', '--debug', '--emisor', 'estudio-que-no-esta'],
    ]) {
      selectIssuer(undefined);
      startDebug({ argv: args, assistant: false, env: {} });
      const { stderr } = await run(...args, '--json');
      setDebugOutput(undefined);
      const lines = stderr.split('\n').filter((line) => line.startsWith(DEBUG_PREFIX));

      expect(lines.some((line) => line.includes('comando=config'))).toBe(true);
      expect(lines.join('\n')).not.toMatch(/estudio|30-?70996581|20-?11111111/i);
      if (!args.includes('estudio-que-no-esta')) expect(lines.join('\n')).toContain('entorno=produccion');
    }
  });

  it('si la config del CUIT de `arcli mcp` se rompe o se saca, sus comandos fallan: no usan otro', async () => {
    selectIssuer(undefined);
    issuerEnvironment();
    openConfigFiles(directory).root.update((saved) => ({ ...saved, emisorEnUso: ESTUDIO }));

    const path = join(directory, 'datos', ANA, 'config.json');
    const saved = readFileSync(path);

    for (const spoil of [() => writeFileSync(path, '{ roto'), () => rmSync(path)]) {
      spoil();
      expect(issuerEnvironment()).toEqual({ ARCLI_EMISOR: ANA });
    }

    writeFileSync(path, saved);
    openConfigFiles(directory).root.update((root) => ({ ...root, emisores: [{ cuit: ESTUDIO }] }));

    const environment = issuerEnvironment();

    expect(environment).toEqual({ ARCLI_EMISOR: ANA });
    vi.stubEnv('ARCLI_EMISOR', environment.ARCLI_EMISOR);

    const { code, stderr, stdout } = await run('config', '--json');

    expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
    expect(JSON.parse(stderr)).toMatchObject({ error: `No tenés configurado el emisor "${ANA}".` });
  });

  it('un pedido de `arcli mcp` con su CUIT frena si la lista desaparece: no usa el de la raíz', () => {
    selectIssuer(undefined);
    issuerEnvironment();

    withOwnIssuer(ESTUDIO, () => {
      issuerEnvironment();
      writeFileSync(rootPath(), readFileSync(join(directory, 'datos', ANA, 'config.json')));
      expect(() => withConfigService((service) => service.getConfig())).toThrow('La lista de tus CUIT ya no está');
      // El comando recibe el suyo, y falla porque ya no está.
      expect(issuerEnvironment()).toEqual({ ARCLI_EMISOR: ESTUDIO });
    });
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
    [
      ['--emisor', 'x', '--debug', 'fc'],
      ['--debug', 'fc'],
    ],
    [
      ['--debug', '--emisor', 'x', 'fc'],
      ['--debug', 'fc'],
    ],
    [['--emisor'], ['--emisor']],
    [[], []],
  ])('%j', (args, expected) => {
    expect(takeLeadingIssuer(['node', 'arcli', ...args])).toEqual(['node', 'arcli', ...expected]);
    takeLeadingIssuer([]);
  });
});
