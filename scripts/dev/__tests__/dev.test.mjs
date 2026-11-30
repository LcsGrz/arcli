import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { productionBlock, readDevConfig, resolveDevEnvironment } from '../dev.mjs';

const SCRIPT = fileURLToPath(new URL('../dev.mjs', import.meta.url));
const devDirectory = () => '/sistema/arcli-dev';

describe('resolveDevEnvironment', () => {
  it('sin ARCLI_CONFIG_DIR, yarn dev usa la carpeta arcli-dev', () => {
    const { directory, env } = resolveDevEnvironment({ devDirectory, env: { PATH: '/bin' }, mode: 'dev' });

    expect(directory).toBe('/sistema/arcli-dev');
    expect(env).toEqual({ ARCLI_CONFIG_DIR: '/sistema/arcli-dev', PATH: '/bin' });
  });

  it('respeta un ARCLI_CONFIG_DIR explícito', () => {
    const { directory, env } = resolveDevEnvironment({
      devDirectory: () => {
        throw new Error('no debería resolver la de dev');
      },
      env: { ARCLI_CONFIG_DIR: ' /tmp/otra ' },
      mode: 'dev',
    });

    expect(directory).toBe(resolve('/tmp/otra'));
    expect(env.ARCLI_CONFIG_DIR).toBe(resolve('/tmp/otra'));
  });

  it('un ARCLI_CONFIG_DIR vacío cuenta como no definido', () => {
    expect(resolveDevEnvironment({ devDirectory, env: { ARCLI_CONFIG_DIR: '  ' }, mode: 'dev' }).directory).toBe(
      '/sistema/arcli-dev',
    );
  });

  it('yarn dev:real saca ARCLI_CONFIG_DIR aunque venga heredada y no toca el entorno original', () => {
    const original = { ARCLI_CONFIG_DIR: '/sistema/arcli-dev', PATH: '/bin' };
    const { directory, env } = resolveDevEnvironment({ devDirectory, env: original, mode: 'real' });

    expect(directory).toBeUndefined();
    expect(env).toEqual({ PATH: '/bin' });
    expect(original.ARCLI_CONFIG_DIR).toBe('/sistema/arcli-dev');
  });
});

describe('productionBlock', () => {
  it('deja correr con la carpeta en testing o vacía', () => {
    expect(productionBlock({ args: ['fc', '-m', '1000', '--emitir'], config: {} })).toBeUndefined();
    expect(
      productionBlock({
        args: [],
        config: { cert: { testing: '/c.crt' }, entornoPorDefecto: 'testing', key: { testing: '/c.key' } },
      }),
    ).toBeUndefined();
  });

  it.each([
    [['fc', '-m', '1000', '--produccion', '--emitir']],
    [['config', 'establecer', 'entorno', 'produccion']],
    [['config', 'establecer', 'cert.produccion', '/c.crt']],
    [['certificado', 'importar', '--produccion', 'x.crt']],
    [['storybook', '--produccion']],
  ])('frena un comando que pide producción: %j', (args) => {
    expect(productionBlock({ args, config: {} })).toMatch(/solo testing/);
  });

  it('deja borrar una clave de producción para arreglar la carpeta', () => {
    const config = { cert: { produccion: '/c.crt' } };

    expect(productionBlock({ args: ['config', 'eliminar', 'cert.produccion'], config })).toBeUndefined();
  });

  it('frena con la carpeta en producción y dice cómo volver a testing', () => {
    const reason = productionBlock({ args: ['fc', '-m', '1000'], config: { entornoPorDefecto: 'produccion' } });

    expect(reason).toContain('`entorno produccion`');
    expect(reason).toContain('`yarn dev config establecer entorno testing`');
    expect(productionBlock({ args: [], config: { entornoPorDefecto: 'produccion' } })).toBeDefined();
  });

  it.each([
    [{ cert: { produccion: '/c.crt' } }, 'cert.produccion'],
    [{ key: { produccion: '/c.key' } }, 'key.produccion'],
    [{ exportacion: { cert: { produccion: '/e.crt' } } }, 'exportacion.cert.produccion'],
    [{ exportacion: { key: { produccion: '/e.key' } } }, 'exportacion.key.produccion'],
  ])('frena con un certificado de producción en la carpeta: %j', (config, key) => {
    expect(productionBlock({ args: ['consultar', 'ultimo'], config })).toContain(`yarn dev config eliminar ${key}`);
  });

  it('config y storybook andan con la carpeta en producción, para revisarla y arreglarla', () => {
    const config = { cert: { produccion: '/c.crt' }, entornoPorDefecto: 'produccion' };

    expect(productionBlock({ args: ['config', 'revisar'], config })).toBeUndefined();
    expect(productionBlock({ args: ['config', 'establecer', 'entorno', 'testing'], config })).toBeUndefined();
    expect(productionBlock({ args: ['storybook'], config })).toBeUndefined();
  });
});

describe('readDevConfig', () => {
  it('sin archivo o con JSON roto, vacía', () => {
    expect(readDevConfig('/no/existe')).toEqual({});
    expect(readDevConfig('/x', () => '{roto')).toEqual({});
    expect(readDevConfig('/x', () => 'null')).toEqual({});
  });

  it('lee el config.json de la carpeta', () => {
    const read = (path) => {
      expect(path).toBe(join('/x', 'config.json'));
      return '{"entornoPorDefecto":"produccion"}';
    };

    expect(readDevConfig('/x', read)).toEqual({ entornoPorDefecto: 'produccion' });
  });
});

describe('el script', () => {
  let directory;

  afterEach(() => {
    if (directory) rmSync(directory, { force: true, recursive: true });
    directory = undefined;
  });

  function run(args, config) {
    directory = mkdtempSync(join(tmpdir(), 'arcli-dev-test-'));
    if (config) writeFileSync(join(directory, 'config.json'), JSON.stringify(config));

    return spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ARCLI_CONFIG_DIR: directory },
    });
  }

  it('sin modo, sale con 2', () => {
    expect(run([]).status).toBe(2);
  });

  it('con la carpeta en producción, frena antes de correr el CLI y dice la carpeta', () => {
    const result = run(['dev', 'fc', '-m', '1000'], { entornoPorDefecto: 'produccion' });

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('solo testing');
    expect(result.stderr).toContain(directory);
    expect(result.stderr).toContain('`yarn dev:real`');
  });
});
