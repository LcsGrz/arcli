import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, expect } from 'vitest';

import { writeArcaPreload } from '../../../testing/arca-preload';
import { type ArcaServer, PROXY_VARIABLES, startArcaServer } from '../../../testing/arca-server';
import { withProgram } from '../../../testing/arcli-program';
import { removeFolder } from '../../../testing/remove-folder';

/**
 * Lo común de los tests que corren el `arcli` compilado, un proceso por comando, contra el ARCA falso y con su propia
 * carpeta de config. Nada sale a la red.
 */
const CLI = resolve('dist/cli/index.js');
const CUIT = '20123456786';
const HANG_MS = 60_000;

export const FC = ['fc', '-m', '1000', '--cs', '--cfinal'];
export const FE = [
  ...['fe', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
  ...['--item', 'Consultoría|1|1500', '--moneda', 'PES'],
];

let directory = '';
let server: ArcaServer;
let isUp = true;

export const arca = () => server;
export const file = (name: string): string => join(directory, name);
/** Dónde está la cola (`readPendingRows`). */
export const location = () => ({ cuit: CUIT, dataDirectory: directory });

/** Con qué se lanza `arcli`: el ARCA falso, y su carpeta de config también como HOME. */
export function arcliCommand(...args: readonly string[]) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ARCLI_CONFIG_DIR: directory,
    FORCE_COLOR: '0',
    HOME: directory,
    NO_UPDATE_NOTIFIER: '1',
    USERPROFILE: directory,
  };

  PROXY_VARIABLES.forEach((name) => delete env[name]);

  const nodeArgs = ['--import', writeArcaPreload(directory, server), CLI, ...args];
  const [command, commandArgs, options] = withProgram(process.env.ARCLI_PROGRAMA, [
    process.execPath,
    nodeArgs,
    { env },
  ]);

  // El cliente de MCP lo lanza por su cuenta, sin pasar por el `spawn` de e2e-setup.ts.
  return { args: [...commandArgs], command, env: options.env };
}

/**
 * Lanza `arcli` en su propio proceso. A los `HANG_MS` se mata, y el código `null` hace fallar el test. `closed` da cómo
 * terminó.
 */
export function startArcli(...args: readonly string[]) {
  const { args: nodeArgs, command, env } = arcliCommand(...args);
  const child = spawn(command, nodeArgs, {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: HANG_MS,
  });
  const read = { stderr: '', stdout: '' };

  for (const name of ['stdout', 'stderr'] as const) {
    child[name].setEncoding('utf8').on('data', (chunk: string) => (read[name] += chunk));
  }

  const closed = once(child, 'close').then(([code]) => {
    expect(existsSync(file('red.txt')) ? readFileSync(file('red.txt'), 'utf8') : '').toBe('');

    return { code: code as number | null, ...read };
  });

  return { child, closed };
}

export const arcli = (...args: readonly string[]) => startArcli(...args).closed;

/** Se cae: conectarse da `ECONNREFUSED`. */
export async function stopArca(): Promise<void> {
  if (isUp) {
    isUp = false;
    await server.stop();
  }
}

export const errorOf = (stderr: string) =>
  JSON.parse(stderr) as { readonly codigo: string; readonly detalles: Record<string, unknown> | null };

/** Registra los hooks: comprueba que esté el `dist/`, y da la carpeta de config y el ARCA falso de cada test. */
export function useArcliProcesses(): void {
  beforeAll(() => {
    if (!existsSync(CLI)) {
      throw new Error('No está dist/cli/index.js: corré `bun run build` antes de `bun run test:e2e`.');
    }
  });

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'arcli-pendientes-e2e-'));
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
    await removeFolder(directory);
  });
}
