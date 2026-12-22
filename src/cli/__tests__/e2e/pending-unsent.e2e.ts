import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ARCA_HOSTS, type ArcaServer, PROXY_VARIABLES, startArcaServer } from '../../../testing/arca-server';

/**
 * Dejar pendiente lo que no se llegó a mandar, con el `arcli` compilado y un proceso por comando: con ARCA caída de verdad
 * (nadie escucha en su puerto), uno lo deja y otro lo lista, lo descarta o lo vuelve a cargar. Nada sale a la red. Los
 * casos, en pending-unsent.command.test.ts.
 */
const CLI = resolve('dist/cli/index.js');
const CUIT = '20123456786';
const HANG_MS = 60_000;

const FC = ['fc', '-m', '1000', '--cs', '--cfinal'];
const FE = [
  ...['fe', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
  ...['--item', 'Consultoría|1|1500', '--moneda', 'PES'],
];

let directory = '';
let server: ArcaServer;
let isUp = true;

const file = (name: string): string => join(directory, name);

/** La red de ARCA al servidor local, y nada más. */
function preload(): string {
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
     syncBuiltinESMExports();`,
  );

  return pathToFileURL(file('arca.mjs')).href;
}

/** Corre `arcli` en su propio proceso. A los `HANG_MS` se mata, y el código `null` hace fallar el test. */
async function arcli(...args: readonly string[]) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ARCLI_CONFIG_DIR: directory,
    FORCE_COLOR: '0',
    HOME: directory,
    NO_UPDATE_NOTIFIER: '1',
    USERPROFILE: directory,
  };

  PROXY_VARIABLES.forEach((name) => delete env[name]);

  const child = spawn(process.execPath, ['--import', preload(), CLI, ...args], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: HANG_MS,
  });
  const read = { stderr: '', stdout: '' };

  for (const name of ['stdout', 'stderr'] as const) {
    child[name].setEncoding('utf8').on('data', (chunk: string) => (read[name] += chunk));
  }

  const [code] = (await once(child, 'close')) as [number | null];

  expect(existsSync(file('red.txt')) ? readFileSync(file('red.txt'), 'utf8') : '').toBe('');

  return { code, ...read };
}

/** Se cae: conectarse da `ECONNREFUSED`. */
async function stopArca(): Promise<void> {
  if (isUp) {
    isUp = false;
    await server.stop();
  }
}

interface Listed {
  readonly pendientes: ReadonlyArray<Record<string, unknown> & { readonly id: string }>;
}

const list = async (): Promise<Listed['pendientes']> =>
  (JSON.parse((await arcli('pendientes', '--json')).stdout) as Listed).pendientes;

const errorOf = (stderr: string) =>
  JSON.parse(stderr) as { readonly codigo: string; readonly detalles: Record<string, unknown> | null };

beforeAll(() => {
  if (!existsSync(CLI)) {
    throw new Error('No está dist/cli/index.js: corré `bun run build` antes de `bun run test:e2e`.');
  }
});

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-sin-enviar-e2e-'));
  server = await startArcaServer({ redirect: false });
  isUp = true;
  writeFileSync(file('cert.pem'), server.cert);
  writeFileSync(file('key.pem'), server.key);
  writeFileSync(
    file('config.json'),
    JSON.stringify({
      cert: { testing: file('cert.pem') },
      consultarPadron: false,
      cuit: CUIT,
      exportacion: { actividad: 620100 },
      key: { testing: file('key.pem') },
      pdf: 'nunca',
      puntoVentaPorDefecto: 3,
    }),
  );
});

afterEach(async () => {
  await stopArca();
  rmSync(directory, { force: true, recursive: true });
});

describe('con ARCA caída', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['fc', FC, { tipoArca: 11, total: 1000 }],
    ['fe', FE, { receptor: 'ACME LLC', tipoArca: 19, total: 1500 }],
  ])('%s: queda pendiente, otro proceso lo muestra y otro lo descarta', async (_name, args, expected) => {
    await stopArca();

    const { code, stderr, stdout } = await arcli(...args, '--emitir', '--json', '--dejar-pendiente');
    const error = errorOf(stderr);

    expect(error).toMatchObject({ codigo: 'UNEXPECTED_ERROR', detalles: { pendiente: expect.any(String) } });
    expect([code, stdout]).toEqual([1, '']);

    const listed = await list();

    expect(listed).toMatchObject([
      { estado: 'sin-enviar', id: error.detalles?.pendiente, numero: null, puntoVenta: 3, ...expected },
    ]);

    expect((await arcli('pendientes', 'descartar', listed[0]?.id ?? '', '--confirmar', '--json')).code).toBe(0);
    expect(await list()).toEqual([]);
  });

  it('sin el flag no queda nada', async () => {
    await stopArca();

    const { code, stderr } = await arcli(...FC, '--emitir', '--json');

    expect(code).toBe(1);
    expect(errorOf(stderr)).toMatchObject({ codigo: 'UNEXPECTED_ERROR', detalles: null });
    expect(await list()).toEqual([]);
  });
});

describe('ARCA se cae a mitad de un lote', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('quedan los que faltan, en orden, y otro proceso los muestra', async () => {
    writeFileSync(
      file('lote.json'),
      JSON.stringify([1000, 2000, 3000].map((montoTotal) => ({ concepto: 'servicios', montoTotal }))),
    );
    server.respond((operation, call) =>
      operation === 'FECompUltimoAutorizado' && call >= 2 ? { estado: 503 } : undefined,
    );

    const args = ['fc', '--cargar', file('lote.json'), '--cfinal', '--emitir', '--json', '--dejar-pendiente'];
    const { code, stderr, stdout } = await arcli(...args);
    const error = errorOf(stderr);

    expect(error).toMatchObject({ codigo: 'BATCH_EMISSION_ERROR', detalles: { procesados: 1, sinProcesar: [2, 3] } });
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject([{ cae: '75123456789012', numero: 42 }]);
    expect(server.count('FECAESolicitar')).toBe(1);

    const listed = await list();

    expect(listed.map(({ total }) => total)).toEqual([2000, 3000]);
    expect(error.detalles?.pendientes).toEqual(listed.map(({ id }) => id));
  });
});
