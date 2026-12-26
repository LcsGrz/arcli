import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { writeNotice } from '../aviso.mjs';
import { NOTICES, productionBlock, readDevConfig, readDevIssuers, resolveDevEnvironment } from '../dev.mjs';

const SCRIPT = fileURLToPath(new URL('../dev.mjs', import.meta.url));
const devDirectory = () => '/sistema/arcli-dev';

describe('resolveDevEnvironment', () => {
  it('sin ARCLI_CONFIG_DIR, bun run dev usa la carpeta arcli-dev', () => {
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

  it('bun run dev:prod saca ARCLI_CONFIG_DIR aunque venga heredada y no toca el entorno original', () => {
    const original = { ARCLI_CONFIG_DIR: '/sistema/arcli-dev', PATH: '/bin' };
    const { directory, env } = resolveDevEnvironment({ devDirectory, env: original, mode: 'prod' });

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
    expect(reason).toContain('`bun run dev config establecer entorno testing`');
    expect(productionBlock({ args: [], config: { entornoPorDefecto: 'produccion' } })).toBeDefined();
  });

  it.each([
    [{ cert: { produccion: '/c.crt' } }, 'cert.produccion'],
    [{ key: { produccion: '/c.key' } }, 'key.produccion'],
    [{ exportacion: { cert: { produccion: '/e.crt' } } }, 'exportacion.cert.produccion'],
    [{ exportacion: { key: { produccion: '/e.key' } } }, 'exportacion.key.produccion'],
  ])('frena con un certificado de producción en la carpeta: %j', (config, key) => {
    expect(productionBlock({ args: ['consultar', 'ultimo'], config })).toContain(`bun run dev config eliminar ${key}`);
  });

  it('config y storybook andan con la carpeta en producción, para revisarla y arreglarla', () => {
    const config = { cert: { produccion: '/c.crt' }, entornoPorDefecto: 'produccion' };

    expect(productionBlock({ args: ['config', 'revisar'], config })).toBeUndefined();
    expect(productionBlock({ args: ['config', 'establecer', 'entorno', 'testing'], config })).toBeUndefined();
    expect(productionBlock({ args: ['storybook'], config })).toBeUndefined();
  });
});

describe('con varios CUIT', () => {
  const ANA = '20111111112';
  const ESTUDIO = '30709965812';
  let directory = '';

  afterEach(() => rmSync(directory, { force: true, recursive: true }));

  /** Una carpeta ya separada: lo de cada CUIT no está en el config.json de la raíz. */
  function separated(byIssuer) {
    directory = mkdtempSync(join(tmpdir(), 'arcli-dev-emisores-'));
    const emisores = Object.keys(byIssuer).map((cuit) => ({ cuit }));
    writeFileSync(join(directory, 'config.json'), JSON.stringify({ emisorEnUso: ANA, emisores }));

    for (const [cuit, config] of Object.entries(byIssuer)) {
      mkdirSync(join(directory, 'datos', cuit), { recursive: true });
      if (config) writeFileSync(join(directory, 'datos', cuit, 'config.json'), JSON.stringify(config));
    }

    const config = readDevConfig(directory);

    return { config, issuers: readDevIssuers(directory, config) };
  }

  it('con todos en testing, corre', () => {
    const folder = separated({ [ANA]: { cuit: ANA, entornoPorDefecto: 'testing' }, [ESTUDIO]: undefined });

    expect(productionBlock({ args: ['fc', '1'], ...folder })).toBeUndefined();
  });

  it.each([ANA, ESTUDIO])('si %s tiene producción, frena y dice con qué CUIT arreglarlo', (cuit) => {
    const testing = { [ANA]: {}, [ESTUDIO]: {} };
    const inProduction = separated({ ...testing, [cuit]: { entornoPorDefecto: 'produccion' } });

    expect(productionBlock({ args: ['fc', '1'], ...inProduction })).toContain(
      `\`bun run dev config establecer entorno testing --emisor ${cuit}\``,
    );
    rmSync(directory, { force: true, recursive: true });

    const withKey = separated({ ...testing, [cuit]: { key: { produccion: '/c.key' } } });

    expect(productionBlock({ args: ['fc', '1'], ...withKey })).toContain(
      `\`bun run dev config eliminar key.produccion --emisor ${cuit}\``,
    );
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

describe('los avisos', () => {
  function written(notice, env = {}, isTTY = false) {
    let output = '';
    writeNotice(notice, { env, stream: { isTTY, write: (text) => (output += text) } });

    return output;
  }

  // `bun run dev:prod` corre con la config real: se prueba el aviso, no el script.
  it('bun run dev:prod avisa en la caja de advertencia, con color solo en una terminal', () => {
    const plain = written(NOTICES.prod);

    expect(plain).toMatch(/^╭─+ CONFIGURACIÓN REAL ─+╮\n/);
    expect(plain).toMatch(/\n╏ {2}`bun run dev:prod` usa tu configuración real de ARCLI\. +│\n/);
    expect(plain).not.toContain('\u001B');
    expect(written(NOTICES.prod, {}, true)).toContain('\u001B[33m\u001B[1mCONFIGURACIÓN REAL');
  });

  it('el frenado dice el motivo, la carpeta y cómo usar la real', () => {
    const box = written(NOTICES.blocked('bun run dev es solo testing.', '/sistema/arcli-dev'));

    expect(box).toContain('┃  bun run dev es solo testing.');
    expect(box).toContain('┃  Carpeta: /sistema/arcli-dev');
    expect(box).toContain('┃  Para usar tu configuración real, a propósito: `bun run dev:prod`.');
  });
});

describe('el script', () => {
  let directory;

  afterEach(() => {
    if (directory) rmSync(directory, { force: true, recursive: true });
    directory = undefined;
  });

  // Sin terminal, como con `| cat`: sin FORCE_COLOR ni NO_COLOR heredados, decide la salida.
  function run(args, config, extraEnv = {}) {
    directory = mkdtempSync(join(tmpdir(), 'arcli-dev-test-'));
    if (config) writeFileSync(join(directory, 'config.json'), JSON.stringify(config));
    const env = { ...process.env };
    delete env.FORCE_COLOR;
    delete env.NO_COLOR;

    return spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { ...env, ARCLI_CONFIG_DIR: directory, ...extraEnv },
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
    expect(result.stderr).toContain('`bun run dev:prod`');
  });

  it('el frenado sale en la caja de error y, sin terminal, sin códigos de color', () => {
    const rows = run(['dev', '--produccion'], { entornoPorDefecto: 'testing' }).stderr.trimEnd().split('\n');

    expect(rows[0]).toMatch(/^╭─+ SOLO TESTING ─+╮$/);
    expect(rows.find((row) => row.includes('solo testing'))).toMatch(/^┃ {2}bun run dev es solo testing/);
    expect(rows.at(-1)).toMatch(/^╰─+╯$/);
    expect(rows.join('\n')).not.toContain('\u001B');
  });

  it('con color forzado, el título del frenado va en el color de error', () => {
    expect(run(['dev', '--produccion'], undefined, { FORCE_COLOR: '1' }).stderr).toContain(
      '\u001B[31m\u001B[1mSOLO TESTING',
    );
  });

  it('con un CUIT en producción que no es el que está en uso, también frena', () => {
    const folder = mkdtempSync(join(tmpdir(), 'arcli-dev-emisores-'));
    const issuer = join(folder, 'datos', '30709965812');

    try {
      mkdirSync(issuer, { recursive: true });
      writeFileSync(join(issuer, 'config.json'), JSON.stringify({ cert: { produccion: '/c.crt' } }));
      writeFileSync(
        join(folder, 'config.json'),
        JSON.stringify({ emisorEnUso: '20111111112', emisores: [{ cuit: '20111111112' }, { cuit: '30709965812' }] }),
      );

      const result = run(['dev', 'fc', '-m', '1000'], undefined, { ARCLI_CONFIG_DIR: folder });

      expect({ status: result.status, stdout: result.stdout }).toEqual({ status: 1, stdout: '' });
      expect(result.stderr).toContain('--emisor 30709965812');
    } finally {
      rmSync(folder, { force: true, recursive: true });
    }
  });

  it('sin modo, el uso sale en la caja de error', () => {
    expect(run([]).stderr).toMatch(/^╭─+ ERROR ─+╮\n/);
  });
});
