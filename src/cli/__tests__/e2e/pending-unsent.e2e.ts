import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { LAST_NUMBER } from '../../../testing/arca-ledger';
import { writeArcaPreload } from '../../../testing/arca-preload';
import { type ArcaServer, PROXY_VARIABLES, startArcaServer } from '../../../testing/arca-server';

/**
 * Dejar pendiente lo que no se llegó a mandar, con el `arcli` compilado y un proceso por comando: con ARCA caída de verdad
 * (nadie escucha en su puerto), uno lo deja y otro lo lista, lo descarta o lo emite. Nada sale a la red. Los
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

  const child = spawn(process.execPath, ['--import', writeArcaPreload(directory, server), CLI, ...args], {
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
  it.each([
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

  it.each([
    ['fc', FC, 'FECAESolicitar', 11],
    ['fe', FE, 'FEXAuthorize', 19],
  ])(
    '%s: cuando vuelve, `reintentar --emitir` lo emite una vez y sale de la lista',
    async (_name, args, emission, type) => {
      const ledger = server.useLedger();

      // Caída con 503 y no apagada: al volver es el mismo servidor.
      server.respond(() => ({ estado: 503 }));

      const left = errorOf((await arcli(...args, '--emitir', '--json', '--dejar-pendiente')).stderr);
      const id = left.detalles?.pendiente;

      expect(id).toEqual(expect.any(String));
      expect(server.count(emission)).toBe(0);

      server.respond(() => undefined);

      const { code, stderr, stdout } = await arcli('pendientes', 'reintentar', '--emitir', '--json');

      expect(ledger.authorizations).toMatchObject([{ number: LAST_NUMBER + 1, type }]);
      expect(server.count(emission)).toBe(1);
      expect(JSON.parse(stdout)).toMatchObject({
        emitidos: 1,
        resultados: [{ cae: ledger.authorizations[0]?.cae, id, resultado: 'emitido' }],
        sinEmitir: 0,
      });
      expect([code, stderr]).toEqual([0, '']);
      expect(await list()).toEqual([]);
    },
  );

  it('sin el flag no queda nada', async () => {
    await stopArca();

    const { code, stderr } = await arcli(...FC, '--emitir', '--json');

    expect(code).toBe(1);
    expect(errorOf(stderr)).toMatchObject({ codigo: 'UNEXPECTED_ERROR', detalles: null });
    expect(await list()).toEqual([]);
  });
});

describe('ARCA se cae a mitad de un lote', () => {
  it('quedan los que faltan, en orden, y otro proceso los muestra', async () => {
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
