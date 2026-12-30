import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { EXPORT_VOUCHER_KINDS } from '../../../modules/catalog/export-kinds';
import { VOUCHER_SHORTCUTS } from '../../../modules/catalog/voucher-kind-map';
import { IS_PROGRAM } from '../../../testing/arcli-program';

/**
 * El `arcli` compilado, como lo usa la gente: un proceso aparte, con su salida, su JSON y su exit code. Sin red ni
 * certificados: cada test usa una carpeta de config vacia con `ARCLI_CONFIG_DIR`. Corre con `bun run test:e2e`,
 * despues de `bun run build`.
 */
const CLI = resolve('dist/cli/index.js');
const VERSION = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;

let configDir = '';

interface Run {
  readonly code: number | null;
  readonly stderr: string;
  readonly stdout: string;
}

function run(...args: string[]): Run {
  const result: SpawnSyncReturns<string> = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ARCLI_CONFIG_DIR: configDir,
      FORCE_COLOR: '0',
      // Sin esto, el HOME real podria aportar tickets o certificados.
      HOME: configDir,
      NO_UPDATE_NOTIFIER: '1',
      USERPROFILE: configDir,
    },
    timeout: 30_000,
  });

  return { code: result.status, stderr: result.stderr, stdout: result.stdout };
}

/** Todo stdout (o stderr) tiene que ser un solo documento JSON, no JSON con texto alrededor. */
function json(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

beforeAll(() => {
  if (!existsSync(CLI)) {
    throw new Error('No está dist/cli/index.js: corré `bun run build` antes de `bun run test:e2e`.');
  }
});

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'arcli-e2e-'));
});

afterEach(() => {
  rmSync(configDir, { force: true, recursive: true });
});

describe('--debug', () => {
  const isDebug = (line: string) => line.startsWith('[debug] ');
  const withoutDebug = ({ stderr, ...rest }: Run): Run => ({
    ...rest,
    stderr: stderr
      .split('\n')
      .filter((line) => !isDebug(line))
      .join('\n'),
  });

  it.each([
    [['config', 'ruta'], 0, 'comando=config ruta'],
    [['consultar', 'fc', '1', '--pv', '1', '--json'], 1, 'error clase=ConfigurationError codigo=CONFIGURATION_ERROR'],
    [['fc', '--no-existe', '--json'], 1, 'codigoExterno=commander.unknownOption'],
  ] as const)('%j: suma solo sus líneas en stderr', (args, code, shown) => {
    const plain = run(...args);
    const byFlag = run(...args, '--debug');

    vi.stubEnv('ARCLI_DEBUG', '1');

    const byVariable = run(...args);

    vi.unstubAllEnvs();
    expect(plain.code).toBe(code);
    expect(plain.stderr.split('\n').filter(isDebug)).toEqual([]);
    for (const result of [byFlag, byVariable]) {
      expect(result.stderr).toMatch(/^\[debug\] \+\d+ms inicio arcli=/);
      expect(result.stderr).toContain(shown);
      expect(result.stderr.split('\n').filter(isDebug).join()).not.toContain('no-existe');
      expect(withoutDebug(result)).toEqual(plain);
    }
  });

  it('el autocompletado no escribe nada, aunque la variable esté', () => {
    vi.stubEnv('ARCLI_DEBUG', '1');

    const result = run('__completar', '--', '--deb');

    vi.unstubAllEnvs();
    expect(result).toEqual({ code: 0, stderr: '', stdout: '--debug\n' });
  });
});

describe('arcli compilado', () => {
  it('--version imprime la versión de package.json', () => {
    const result = run('--version');

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout.trim()).toBe(VERSION);
  });

  it('-V imprime la versión también después de un subcomando', () => {
    const result = run('config', '-V');

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout.trim()).toBe(VERSION);
  });

  it('un valor que empieza con -V es una opción desconocida, no la versión (exit 1)', () => {
    const result = run('config', 'establecer', 'cuenta', '0110599520000012345678', '-Ventas.sa', '--json');

    expect(result.stdout).toBe('');
    expect(json(result.stderr)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: 'opción desconocida `-Ventas.sa`',
    });
    expect(result.code).toBe(1);
  });

  it('--ayuda muestra la tabla de comprobantes, con las E', () => {
    const result = run('--ayuda');

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Comprobantes (atajo por familia y letra)');
    expect(result.stdout).toMatch(/nota-credito\s+nca\s+ncb\s+ncc\s+nce/);
  });

  it('cada atajo tiene su ayuda', () => {
    for (const shortcut of [...VOUCHER_SHORTCUTS, ...EXPORT_VOUCHER_KINDS.map((kind) => kind.shortcut)]) {
      const result = run(shortcut, '--ayuda');

      expect(result.code, shortcut).toBe(0);
      expect(result.stdout, shortcut).toContain(`Uso: arcli ${shortcut}`);
    }
  });

  it('arcli ejemplos termina bien', () => {
    const result = run('ejemplos');

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('arcli fc');
  });
});

describe('errores con --json', () => {
  it.each([
    [['noexiste', '--json'], 'comando desconocido `noexiste`'],
    [['fc', '--opcion-rara', '--json'], 'opción desconocida `--opcion-rara`'],
    [['fc', '--monto', 'abc', '--json'], '`--monto` "abc" no es válido'],
    [['config', 'establecer', 'cuit', '123', '--json'], 'El CUIT "123" no es válido'],
  ])('%j es INPUT_VALIDATION_ERROR: un solo JSON en stderr y exit 1', (args, message) => {
    const result = run(...args);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(json(result.stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(json(result.stderr).error).toContain(message);
  });

  it('sin CUIT corta con CONFIGURATION_ERROR antes de ir a ARCA', () => {
    const result = run('fc', '-m', '1000', '--cs', '--cfinal', '--previsualizar', '--json');

    expect(result.code).toBe(1);
    expect(json(result.stderr)).toMatchObject({
      codigo: 'CONFIGURATION_ERROR',
      error: expect.stringContaining('CUIT'),
    });
  });

  it('un config.json roto es CONFIGURATION_ERROR con la ruta, y no se pisa', () => {
    const path = join(configDir, 'config.json');

    writeFileSync(path, '{roto');

    const result = run('config', '--json');

    expect(result.code).toBe(1);
    expect(json(result.stderr)).toMatchObject({ codigo: 'CONFIGURATION_ERROR', detalles: { ruta: path } });
    expect(readFileSync(path, 'utf8')).toBe('{roto');
  });
});

describe('config en ARCLI_CONFIG_DIR', () => {
  it('guarda en la carpeta indicada y la lee en la corrida siguiente', () => {
    expect(run('config', 'establecer', 'cuit', '20-40950976-3').code).toBe(0);
    expect(run('config', 'establecer', 'puntoVenta', '3').code).toBe(0);

    const result = run('config', '--json');

    expect(result.code).toBe(0);
    expect(json(result.stdout)).toMatchObject({ cuit: '20409509763', puntoVenta: 3 });
    expect(run('config', 'ruta').stdout.trim()).toBe(join(configDir, 'config.json'));
  });

  it('config revisar no es un error aunque falte todo: ok false y exit 0', () => {
    const result = run('config', 'revisar', '--json');

    expect(result.code).toBe(0);
    expect(json(result.stdout)).toMatchObject({ ok: false });
  });
});

/**
 * Lo que tarda en cargar y solo hace falta al correr un comando: ARCA, las preguntas, MCP, los teléfonos, los módulos de
 * facturación y lo que arma el archivo de `--exportar`.
 */
const ACTION_ONLY =
  /node_modules\/(@arcasdk|@inquirer|@modelcontextprotocol|libphonenumber-js|node-forge|ora)\/|dist\/(modules\/(billing|emission|export|export-file|pending)\/|lib\/files\/xlsx)/;

/** Los módulos de `ACTION_ONLY` que cargó de verdad el proceso, anotados por un hook de Node. */
function loadedForActions(...args: string[]): string[] {
  const preload = join(configDir, 'anotar-modulos.mjs');
  const log = join(configDir, 'modulos.txt');

  writeFileSync(log, '');
  writeFileSync(
    preload,
    `import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  load(url, context, next) {
    appendFileSync(${JSON.stringify(log)}, url + '\\n');

    return next(url, context);
  },
});
`,
  );
  vi.stubEnv('NODE_OPTIONS', `--import=${pathToFileURL(preload).href}`);

  try {
    run(...args);
  } finally {
    vi.unstubAllEnvs();
  }

  const loaded = readFileSync(log, 'utf8').split('\n');

  expect(loaded).toContain(pathToFileURL(CLI).href);

  return loaded.filter((url) => ACTION_ONLY.test(url));
}

// En el programa armado todo es un solo archivo.
describe.skipIf(IS_PROGRAM)('cada comando se carga recién al usarlo', () => {
  it.each([
    ['--version', ['--version']],
    ['--ayuda', ['--ayuda']],
    ['la ayuda de un comando', ['fc', '--ayuda']],
    ['el autocompletado', ['__completar', '--', 'nca', '--ac', '']],
  ])('%s no carga ARCA ni facturación', (_name, args) => {
    expect(loadedForActions(...args)).toEqual([]);
  });

  it('facturar sí los carga (si no, los de arriba no probarían nada)', () => {
    const loaded = loadedForActions('fc', '-m', '1000', '--cs', '--cfinal').join('\n');

    expect(loaded).toContain('node_modules/@arcasdk/core/');
    expect(loaded).toContain('dist/modules/billing/');
    // Los teléfonos, recién al armar un chat de WhatsApp.
    expect(loaded).not.toContain('libphonenumber-js');
  });

  it('solo `arcli mcp` carga MCP', () => {
    expect(loadedForActions('mcp').join('\n')).toContain('node_modules/@modelcontextprotocol/server/');
  });
});
