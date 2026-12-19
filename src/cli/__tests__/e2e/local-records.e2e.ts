import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ARCA_HOSTS, type ArcaServer, PROXY_VARIABLES, startArcaServer } from '../../../testing/arca-server';

/**
 * LIBRO-1 PR 2 (diseño, sección 6): el `arcli` compilado contra el ARCA falso, guardando en la carpeta de datos de
 * verdad. Si no puede guardar, la emisión sale igual (exit 0, el CAE en stdout) con el aviso en stderr y
 * `guardadoLocal` en el JSON. Nada sale a la red.
 */
const CLI = resolve('dist/cli/index.js');
const HANG_MS = 60_000;
const CUIT = '20123456786';
/**
 * Con la base tomada, el reloj de `performance.now` del proceso de `arcli` corre esto más rápido (solo en el test): la
 * espera de cada sentencia (5 s) y el presupuesto de los reintentos (30 s) se cumplen en una fracción.
 */
const CLOCK_SPEED = 20;
const DO_NOT_REPEAT = /No (lo|los) vuelvas a emitir/g;

let directory = '';
let server: ArcaServer;
const children: ChildProcess[] = [];

const file = (...parts: string[]): string => join(directory, ...parts);
const vouchersFile = () => file('datos', CUIT, 'testing', 'comprobantes.db');
const plain = (text: string) => text.replace(/[│┃║╏╎┊▎|\s]+/g, ' ');

/** La red de ARCA al servidor local, y nada más; con `fastClock`, `performance.now` más rápido. */
function preload(fastClock: boolean): string {
  writeFileSync(
    file('arca.mjs'),
    `import { appendFileSync } from 'node:fs';
     import dns from 'node:dns';
     import https from 'node:https';
     import { syncBuiltinESMExports } from 'node:module';
     import net from 'node:net';
     const block = (target) => {
       appendFileSync(${JSON.stringify(file('red.txt'))}, target + '\\n');
       throw new Error('Este test no puede usar la red: ' + target);
     };
     const { connect } = net.Socket.prototype;
     net.Socket.prototype.connect = function (...args) {
       const flat = args.flat();
       const options = flat.find((arg) => typeof arg === 'object' && arg !== null);
       const done = flat.find((arg) => typeof arg === 'function');
       return ${JSON.stringify(ARCA_HOSTS)}.includes(options?.host)
         ? connect.call(this, { host: '127.0.0.1', port: ${server.port} }, done)
         : block(options?.host + ':' + options?.port);
     };
     dns.lookup = (host) => block('dns ' + host);
     https.globalAgent.options.ca = ${JSON.stringify(server.cert)};
     syncBuiltinESMExports();
     if (${fastClock}) {
       const now = performance.now.bind(performance);
       const start = now();
       performance.now = () => start + (now() - start) * ${CLOCK_SPEED};
     }`,
  );

  return pathToFileURL(file('arca.mjs')).href;
}

async function run(args: readonly string[], { fastClock = false } = {}) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ARCLI_CONFIG_DIR: directory,
    FORCE_COLOR: '0',
    HOME: directory,
    NO_UPDATE_NOTIFIER: '1',
    USERPROFILE: directory,
  };

  PROXY_VARIABLES.forEach((name) => delete env[name]);

  const child = spawn(process.execPath, ['--import', preload(fastClock), CLI, ...args, '--json'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const read = { stderr: '', stdout: '' };

  for (const name of ['stdout', 'stderr'] as const) {
    child[name].setEncoding('utf8').on('data', (chunk: string) => (read[name] += chunk));
  }

  const timer = setTimeout(() => child.kill('SIGKILL'), HANG_MS);
  const [code] = (await once(child, 'close')) as [number | null];

  clearTimeout(timer);
  expect(existsSync(file('red.txt')) ? readFileSync(file('red.txt'), 'utf8') : '').toBe('');

  return { code, ...read };
}

/** Otro proceso que tiene la base tomada entera (`BEGIN EXCLUSIVE`) hasta que se lo mata. */
async function holdDatabase(): Promise<void> {
  const holder = spawn(
    process.execPath,
    [
      '--no-warnings',
      '-e',
      `const { DatabaseSync } = require('node:sqlite');
       const database = new DatabaseSync(${JSON.stringify(vouchersFile())});
       database.exec('BEGIN EXCLUSIVE');
       process.stdout.write('tomada\\n');
       setInterval(() => undefined, 1000);`,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );

  children.push(holder);

  const [chunk] = (await once(holder.stdout, 'data')) as [Buffer];

  expect(chunk.toString()).toContain('tomada');
}

const INVOICE = ['fc', '-m', '1000', '--cs', '--cfinal', '--emitir'];

beforeAll(() => {
  if (!existsSync(CLI)) {
    throw new Error('No está dist/cli/index.js: corré `bun run build` antes de `bun run test:e2e`.');
  }
});

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-datos-e2e-'));
  server = await startArcaServer({ redirect: false });
  writeFileSync(file('cert.pem'), server.cert);
  writeFileSync(file('key.pem'), server.key);
  writeFileSync(
    file('config.json'),
    JSON.stringify({
      cert: { testing: file('cert.pem') },
      consultarPadron: false,
      cuit: CUIT,
      key: { testing: file('key.pem') },
      pdf: 'nunca',
      puntoVentaPorDefecto: 3,
    }),
  );
});

afterEach(async () => {
  for (const child of children.splice(0)) {
    child.kill('SIGKILL');
    await once(child, 'close').catch(() => undefined);
  }

  await server.stop();

  if (existsSync(file('datos'))) {
    chmodSync(file('datos'), 0o700);
  }

  rmSync(directory, { force: true, recursive: true });
});

describe('se guarda lo emitido (LIBRO-1 PR 2)', () => {
  it('la emisión crea la base y dice guardado', async () => {
    const result = await run(INVOICE);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toMatchObject({ cae: '75123456789012', guardadoLocal: { guardado: true } });
    expect(existsSync(vouchersFile())).toBe(true);
  });
});

describe('si no se puede guardar, la emisión sale igual', () => {
  // En Windows un permiso de solo lectura en la carpeta no impide crear archivos, y como root tampoco.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'carpeta de datos de solo lectura: exit 0, CAE en stdout, aviso en stderr y guardadoLocal solo-lectura',
    async () => {
      mkdirSync(file('datos'));
      chmodSync(file('datos'), 0o500);

      const result = await run(INVOICE);

      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        cae: '75123456789012',
        estado: 'aprobado',
        guardadoLocal: { guardado: false, motivo: 'solo-lectura' },
      });
      expect(plain(result.stderr)).toMatch(DO_NOT_REPEAT);
      expect(plain(result.stderr)).toContain('75123456789012');
    },
  );

  it('un lote con la base tomada por otro proceso: se intenta una vez, el resto base-tomada, un solo aviso', async () => {
    // La base existe (la crea una emisión) y otro proceso la toma entera.
    expect((await run(INVOICE)).code).toBe(0);
    await holdDatabase();

    const batch = file('lote.json');
    const item = { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 1000 };

    writeFileSync(batch, JSON.stringify([item, item, item]));

    const result = await run(['fc', '--cargar', batch, '--emitir'], { fastClock: true });
    const vouchers = JSON.parse(result.stdout) as Array<Record<string, unknown>>;

    expect(result.code).toBe(0);
    expect(vouchers.map(({ guardadoLocal, numero }) => [numero, guardadoLocal])).toEqual(
      [43, 44, 45].map((numero) => [numero, { guardado: false, motivo: 'base-tomada' }]),
    );
    expect(server.count('FECAESolicitar')).toBe(4);
    expect(plain(result.stderr).match(DO_NOT_REPEAT)).toHaveLength(1);
    expect(plain(result.stderr)).toMatch(/fc 43, 44 y 45 del punto de venta 3: la base la está usando otro ARCLI/);
  });
});
