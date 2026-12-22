import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openSqlitePendingStore } from '../../../services/data';
import { ARCA_HOSTS, type ArcaServer, PROXY_VARIABLES, startArcaServer } from '../../../testing/arca-server';
import { pendingDatabaseFile, type PendingRow, readPendingRows } from '../../../testing/pending-database';

/**
 * La venta guardada antes de mandarla a ARCA, con el `arcli` compilado contra el ARCA falso: el proceso se mata o se
 * interrumpe de verdad mientras espera la respuesta, y la fila se lee después. Nada sale a la red. Los estados, las
 * familias y las superficies, en pending-emission.test.ts, .command.test.ts y .assistant.test.ts.
 */
const CLI = resolve('dist/cli/index.js');
const CUIT = '20123456786';
const HANG_MS = 60_000;
/** Entre señales que cuentan por separado (`REPEATED_SIGNAL_MS`). */
const SIGNAL_MS = 700;
const MINUTE = 60_000;

let directory = '';
let server: ArcaServer;
let children: ChildProcess[] = [];

const file = (...parts: string[]): string => join(directory, ...parts);
const location = () => ({ cuit: CUIT, dataDirectory: directory });
const rows = () => readPendingRows(location());
const plain = (text: string) => text.replace(/[│┃║╏╎┊▎|\s]+/g, ' ');

const FAMILIES = [
  {
    args: ['fc', '-m', '1000', '--cs', '--cfinal', '--emitir', '--json'],
    entrada: { concepto: 'servicios', montoTotal: 1000 },
    name: 'fc',
    numero: 42,
    operation: 'FECAESolicitar',
    request: { CbteDesde: 42, CbteTipo: 11, ImpTotal: 1000 },
  },
  {
    args: [
      ...['fe', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
      ...['--item', 'Consultoría|1|1500', '--moneda', 'PES', '--emitir', '--json'],
    ],
    entrada: { receptorNombre: 'ACME LLC' },
    name: 'fe',
    numero: 8,
    operation: 'FEXAuthorize',
    request: { Cbte_Tipo: 19, Cbte_nro: 8, Id: 42, Imp_total: 1500 },
  },
] as const;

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

/** Lanza `arcli`; `closed` da cómo terminó. A los `HANG_MS` se mata, y el código `null` hace fallar el test. */
function start(args: readonly string[]) {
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
  });
  const read = { stderr: '', stdout: '' };
  const timer = setTimeout(() => child.kill('SIGKILL'), HANG_MS);

  children.push(child);

  for (const name of ['stdout', 'stderr'] as const) {
    child[name].setEncoding('utf8').on('data', (chunk: string) => (read[name] += chunk));
  }

  const closed = once(child, 'close').then(([code]) => {
    clearTimeout(timer);
    expect(existsSync(file('red.txt')) ? readFileSync(file('red.txt'), 'utf8') : '').toBe('');

    return { code: code as number | null, ...read };
  });

  return { child, closed };
}

/** Hace que ARCA reciba la emisión y no conteste. La promesa, cuando llegó, con lo guardado en ese momento. */
function holdEmission(operation: string): Promise<readonly PendingRow[]> {
  return new Promise((received) => {
    server.respond((name) => {
      if (name !== operation) {
        return undefined;
      }

      received(rows());

      return 'cuelga';
    });
  });
}

beforeAll(() => {
  if (!existsSync(CLI)) {
    throw new Error('No está dist/cli/index.js: corré `bun run build` antes de `bun run test:e2e`.');
  }
});

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-pendientes-e2e-'));
  server = await startArcaServer({ redirect: false });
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
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await once(child, 'close');
    }
  }

  children = [];
  await server.stop();

  if (existsSync(file('datos', CUIT, 'testing'))) {
    chmodSync(file('datos', CUIT, 'testing'), 0o700);
  }

  rmSync(directory, { force: true, recursive: true });
});

describe('esperando la respuesta de ARCA', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(FAMILIES)('$name: si el proceso muere (SIGKILL), la venta queda y se lee después', async (family) => {
    const received = holdEmission(family.operation);
    const { child, closed } = start(family.args);
    const atSending = await received;

    child.kill('SIGKILL');
    await closed;

    const expected = { entrada: family.entrada, estado: 'enviando', numero: family.numero, solicitud: family.request };

    expect(atSending).toMatchObject([expected]);
    expect(rows()).toMatchObject([expected]);

    // Otro ARCLI, seis minutos después: la ve en la cola, sin confirmar.
    const queue = await openSqlitePendingStore({
      clock: { now: () => new Date(Date.now() + 6 * MINUTE) },
      cuit: CUIT,
      dataDirectory: directory,
      environment: 'testing',
      onRecovered: () => undefined,
      onTablesRestored: () => undefined,
      version: '0.0.0-test',
    }).list();

    expect(queue).toMatchObject([{ estado: 'sin-confirmar', numero: family.numero }]);
  });

  // En Windows `child.kill` mata sin avisar.
  // Tests primero: pasa a it() al implementarlo.
  it.skipIf(process.platform === 'win32').fails.each(FAMILIES)(
    '$name: con dos Ctrl+C queda sin confirmar',
    async (family) => {
      const received = holdEmission(family.operation);
      const { child, closed } = start(family.args);

      await received;
      child.kill('SIGINT');
      await pause(SIGNAL_MS);
      child.kill('SIGINT');

      const { stderr } = await closed;

      expect(JSON.parse(stderr)).toMatchObject({ codigo: 'EMISSION_UNCERTAIN' });
      expect(rows()).toMatchObject([{ estado: 'sin-confirmar', numero: family.numero }]);
    },
  );
});

describe('lo que nunca queda en pendientes.db', () => {
  /** Los bytes de la base y de lo que SQLite deje al lado. */
  function storedBytes(): string {
    const database = pendingDatabaseFile(location());
    const folder = dirname(database);

    return existsSync(folder)
      ? readdirSync(folder)
          .filter((name) => name.startsWith('pendientes.db'))
          .map((name) => readFileSync(join(folder, name), 'latin1'))
          .join('\n')
      : '';
  }

  /** Un renglón del medio del PEM: el encabezado solo no alcanza para encontrarlo. */
  const pemLine = (pem: string) => pem.split(/\r?\n/)[5] ?? '';

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(FAMILIES)(
    '$name: el ticket, la firma, el certificado ni la clave, con CAE y con un corte',
    async (family) => {
      expect((await start(family.args).closed).code).toBe(0);

      // El error de red trae la solicitud SOAP, con el ticket adentro.
      const received = holdEmission(family.operation);
      const { closed } = start(family.args);

      await received;
      server.drop();
      expect(JSON.parse((await closed).stderr)).toMatchObject({ codigo: 'EMISSION_UNCERTAIN' });
      expect(server.requests.find(({ operation }) => operation === family.operation)?.body).toMatch(/Token>token</);

      expect(rows().map(({ estado }) => estado)).toEqual(['emitido', 'sin-confirmar']);

      // `token` y `firma` son los valores del ticket del ARCA falso ("confirmar" sí puede estar).
      const stored = storedBytes();

      expect(stored).not.toMatch(/token|\bfirma\b|BEGIN (CERTIFICATE|PRIVATE KEY)/i);
      expect(pemLine(server.cert)).toHaveLength(64);
      expect(stored).not.toContain(pemLine(server.cert));
      expect(stored).not.toContain(pemLine(server.key));
    },
  );
});

describe('si no se puede guardar', () => {
  // En Windows un permiso de solo lectura en la carpeta no impide crear archivos, y como root tampoco.
  // Tests primero: pasa a it() al implementarlo.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0).fails.each(FAMILIES)(
    '$name: con la carpeta de solo lectura se manda igual, con un aviso, y no cambia el exit code',
    async (family) => {
      mkdirSync(file('datos', CUIT, 'testing'), { recursive: true });
      chmodSync(file('datos', CUIT, 'testing'), 0o500);

      const { code, stderr, stdout } = await start(family.args).closed;
      const result = JSON.parse(stdout) as { readonly avisos: string[] };

      expect(code).toBe(0);
      expect(server.count(family.operation)).toBe(1);
      expect(result).toMatchObject({ cae: '75123456789012', estado: 'aprobado' });
      expect(result.avisos.join('\n')).toMatch(/antes de (mandar|enviar)/i);
      expect(plain(stderr)).toMatch(/antes de (mandar|enviar)/i);
    },
  );
});
