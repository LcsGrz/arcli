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

import { billingRequest, emissionPending } from '../../../modules/pending/__tests__/pending-store.fixtures';
import { wsfeRow } from '../../../modules/pending/__tests__/voucher-match.fixtures';
import type { StoredPending } from '../../../modules/pending/pending-store';
import { SENDING_EXPIRES_MS } from '../../../modules/pending/pending-times';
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
  it.each(FAMILIES)('$name: si el proceso muere (SIGKILL), la venta queda y se lee después', async (family) => {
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
  it.skipIf(process.platform === 'win32').each(FAMILIES)(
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

describe('ARCA autoriza y corta sin contestar: se consulta el número', () => {
  const LOOKS = { fc: 'FECompConsultar', fe: 'FEXGetCMP' } as const;
  /** Muy por debajo de los 30 segundos de la verificación: si algo quedara esperando, el proceso no terminaría antes. */
  const SOON_MS = 20_000;

  /** Corta la emisión `call` (desde 1) y deja en su número lo que diga `keep`. */
  const cutAt = (operation: string, call: number, keep: (voucher: string) => string | undefined) =>
    server.respond((name, times) => (name === operation && times === call ? { corta: keep } : undefined));

  it.each(FAMILIES)('$name: es el nuestro, sale con su CAE y el proceso termina enseguida', async (family) => {
    cutAt(family.operation, 1, (voucher) => voucher);

    const startedAt = performance.now();
    const { code, stderr, stdout } = await start(family.args).closed;

    expect([code, stderr]).toEqual([0, '']);

    const result = JSON.parse(stdout) as { readonly avisos: string[] };

    expect(performance.now() - startedAt).toBeLessThan(SOON_MS);
    expect(result).toMatchObject({ cae: '75123456789012', estado: 'aprobado', numero: family.numero });
    expect(result.avisos.join('\n')).toMatch(/se cortó la conexión.*consult/is);
    expect([server.count(family.operation), server.count(LOOKS[family.name])]).toEqual([1, 1]);
    expect(rows()).toMatchObject([{ cae: '75123456789012', estado: 'emitido', numero: family.numero }]);

    // Quedó guardado en esta computadora: se lee sin ARCA.
    expect(existsSync(file('datos', CUIT, 'testing', 'comprobantes.db'))).toBe(true);
  });

  it.each([
    { ...FAMILIES[0], keep: (voucher: string) => voucher.replace(/<ImpTotal>[^<]*/, '<ImpTotal>5000') },
    { ...FAMILIES[1], keep: (voucher: string) => voucher.replace(/<Imp_total>[^<]*/, '<Imp_total>5000') },
  ])('$name: si lo ocupa otro, el error lo dice y no se manda de nuevo', async (family) => {
    cutAt(family.operation, 1, family.keep);

    const { code, stderr, stdout } = await start(family.args).closed;
    const [saved] = rows();

    expect(saved).toMatchObject({ cae: null, estado: 'sin-enviar', numero: null });
    expect(JSON.parse(stderr)).toMatchObject({
      codigo: 'EMISSION_UNCERTAIN',
      detalles: { numero: family.numero, pendiente: saved?.id },
      error: expect.stringMatching(/otro comprobante/i),
    });
    expect([code, stdout]).toEqual([1, '']);
    expect([server.count(family.operation), server.count(LOOKS[family.name])]).toEqual([1, 1]);
  });

  it('un lote cortado en el 2.º: lo confirma y emite el 3.º, sin repetir ninguno', async () => {
    writeFileSync(
      file('lote.json'),
      JSON.stringify([1000, 2000, 3000].map((montoTotal) => ({ concepto: 'servicios', montoTotal }))),
    );
    // El ARCA falso da siempre el mismo CAE, que en la cola no se repite: el cortado queda con otro.
    cutAt('FECAESolicitar', 2, (voucher) => voucher.replace('75123456789012', '75123456789043'));

    const { stdout } = await start(['fc', '--cargar', file('lote.json'), '--cfinal', '--emitir', '--json']).closed;

    expect((JSON.parse(stdout) as Array<{ numero: number }>).map(({ numero }) => numero)).toEqual([42, 43, 44]);
    expect([server.count('FECAESolicitar'), server.count('FECompConsultar')]).toEqual([3, 1]);
    expect(rows()[1]).toMatchObject({ cae: '75123456789043', estado: 'emitido', numero: 43 });
  });

  it.each(FAMILIES)(
    '$name: si el proceso muere esperando para guardar el comprobante, la venta sigue en la cola',
    async (family) => {
      // Crea las bases.
      expect((await start(family.args).closed).code).toBe(0);

      const release = await holdPendings(file('datos', CUIT, 'testing', 'comprobantes.db'));
      const asked = new Promise<void>((received) => {
        server.respond((name) => {
          if (name === LOOKS[family.name]) {
            received();
          }

          // Otro CAE: el de la primera ya está en la cola.
          return name === family.operation
            ? { corta: (voucher) => voucher.replace('75123456789012', '75123456789043') }
            : undefined;
        });
      });
      const { child, closed } = start(family.args);

      await asked;
      // Ya contestó la consulta: espera `comprobantes.db`.
      await pause(2000);
      child.kill('SIGKILL');

      const { stdout } = await closed;

      await release();
      expect(stdout).toBe('');
      expect(rows()).toMatchObject([{ estado: 'emitido' }, { cae: null, estado: 'sin-confirmar' }]);
    },
  );

  // En Windows `child.kill` mata sin avisar.
  describe.skipIf(process.platform === 'win32')('Ctrl+C mientras se consulta', () => {
    /** Emite, se corta y la consulta no contesta. `asked`, cuando ARCA la recibe (o el proceso termina antes). */
    function startHeld(family: (typeof FAMILIES)[number], behavior: 'cuelga' | number) {
      const asked = new Promise<void>((received) => {
        server.respond((name) => {
          if (name === family.operation) {
            return { corta: (voucher) => voucher };
          }

          if (name === LOOKS[family.name]) {
            received();

            return behavior;
          }

          return undefined;
        });
      });
      const { child, closed } = start(family.args);

      return { asked: Promise.race([asked, closed]), child, closed };
    }

    it.each(FAMILIES)('$name: con el segundo sale el error de hoy, sin demora', async (family) => {
      const { asked, child, closed } = startHeld(family, 'cuelga');

      await asked;
      expect(server.count(LOOKS[family.name])).toBe(1);
      child.kill('SIGINT');
      await pause(SIGNAL_MS);
      child.kill('SIGINT');

      const cutAtMs = performance.now();
      const { stderr, stdout } = await closed;

      expect(performance.now() - cutAtMs).toBeLessThan(5000);
      expect(JSON.parse(stderr)).toMatchObject({
        codigo: 'EMISSION_UNCERTAIN',
        detalles: { pendiente: rows()[0]?.id },
      });
      expect(stdout).toBe('');
      expect(child.signalCode).toBe('SIGINT');
      expect(rows()).toMatchObject([{ estado: 'sin-confirmar', numero: family.numero }]);
      expect(server.count(family.operation)).toBe(1);
    });

    it('con uno solo espera la consulta y sale el CAE', async () => {
      const [family] = FAMILIES;
      const { asked, child, closed } = startHeld(family, 2000);

      await asked;
      expect(server.count(LOOKS[family.name])).toBe(1);
      child.kill('SIGINT');

      expect(JSON.parse((await closed).stdout)).toMatchObject({ cae: '75123456789012', numero: family.numero });
      expect(rows()).toMatchObject([{ estado: 'emitido' }]);
    });
  });
});

/** Otro proceso que tiene una base (`pendientes.db`) tomada entera hasta que se lo mata con la función que devuelve. */
async function holdPendings(path = pendingDatabaseFile(location())): Promise<() => Promise<void>> {
  const holder = spawn(
    process.execPath,
    [
      '--no-warnings',
      '-e',
      `const { DatabaseSync } = require('node:sqlite');
       const database = new DatabaseSync(${JSON.stringify(path)});
       database.exec('BEGIN EXCLUSIVE');
       process.stdout.write('tomada\\n');
       setInterval(() => undefined, 1000);`,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );

  children.push(holder);

  const [chunk] = (await once(holder.stdout, 'data')) as [Buffer];

  expect(chunk.toString()).toContain('tomada');

  return async () => {
    holder.kill('SIGKILL');
    await once(holder, 'close');
  };
}

// En Windows `child.kill` mata sin avisar.
describe.skipIf(process.platform === 'win32')('Ctrl+C mientras se espera la base tomada', () => {
  const NUMBER_QUERIES = { fc: 'FECompUltimoAutorizado', fe: 'FEXGetLast_CMP' } as const;
  /** Ya terminó de pedir el número y está esperando la base. */
  const WAITING_MS = 1000;

  /** La promesa, cuando ARCA recibe `operation`. */
  const receives = (operation: string) =>
    new Promise<void>((received) => {
      server.respond((name) => {
        if (name === operation) {
          received();
        }

        return undefined;
      });
    });

  function writeBatch(): string {
    writeFileSync(
      file('lote.json'),
      JSON.stringify([1000, 2000, 3000].map((montoTotal) => ({ concepto: 'servicios', montoTotal }))),
    );

    return file('lote.json');
  }

  it.each(FAMILIES)('$name: no se manda ni queda pendiente', async (family) => {
    // Crea la base.
    expect((await start(family.args).closed).code).toBe(0);

    const release = await holdPendings();
    const asked = receives(NUMBER_QUERIES[family.name]);
    const { child, closed } = start(family.args);

    await asked;
    await pause(WAITING_MS);
    child.kill('SIGINT');

    const { stdout } = await closed;

    await release();
    expect(server.count(family.operation)).toBe(1);
    expect(stdout).toBe('');
    expect(child.signalCode).toBe('SIGINT');
    expect(rows().map(({ estado }) => estado)).toEqual(['emitido']);
  });

  it('un lote, esperando por el primero: no se manda ninguno', async () => {
    expect((await start(FAMILIES[0].args).closed).code).toBe(0);

    const release = await holdPendings();
    const asked = receives('FECompUltimoAutorizado');
    const { child, closed } = start(['fc', '--cargar', writeBatch(), '--cfinal', '--emitir', '--json']);

    await asked;
    await pause(WAITING_MS);
    child.kill('SIGINT');
    await closed;
    await release();

    expect(server.count('FECAESolicitar')).toBe(1);
    expect(rows()).toHaveLength(1);
  });

  it('un lote, cerrando el primero con CAE: no se manda ninguno más', async () => {
    expect((await start(FAMILIES[0].args).closed).code).toBe(0);

    const ANSWERS_MS = 2000;
    const received = new Promise<void>((resolveReceived) => {
      server.respond((name) => {
        if (name !== 'FECAESolicitar') {
          return undefined;
        }

        resolveReceived();

        return ANSWERS_MS;
      });
    });
    const { child, closed } = start(['fc', '--cargar', writeBatch(), '--cfinal', '--emitir', '--json']);

    await received;

    const release = await holdPendings();

    await pause(ANSWERS_MS + WAITING_MS);
    child.kill('SIGINT');

    const { code, stderr, stdout } = await closed;

    await release();
    // El de antes y el primero del lote.
    expect(server.count('FECAESolicitar')).toBe(2);
    expect(JSON.parse(stdout)).toMatchObject([{ cae: '75123456789012' }]);
    // Antes del JSON va el aviso de que no se pudo cerrar.
    expect(JSON.parse(stderr.slice(stderr.indexOf('{')))).toMatchObject({
      codigo: 'BATCH_EMISSION_ERROR',
      detalles: { codigoCausa: 'CANCELLED', procesados: 1, sinProcesar: [2, 3] },
    });
    expect(code).toBe(1);
  });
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

  it.each(FAMILIES)(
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
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0).each(FAMILIES)(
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

describe('arcli pendientes descartar, con otro ARCLI trabajando a la vez', () => {
  /** La cola como la vería otro ARCLI `agoMs` atrás. */
  const queue = (agoMs = 0) =>
    openSqlitePendingStore({
      clock: { now: () => new Date(Date.now() - agoMs) },
      ...location(),
      environment: 'testing',
      onRecovered: () => undefined,
      onTablesRestored: () => undefined,
      version: '0.0.0-test',
    });
  /** Más que el máximo que un envío puede tardar en llegar, sin esperarlo. */
  const LONG_AGO = SENDING_EXPIRES_MS + MINUTE;

  /** Una venta que se mandó hace rato sin respuesta y cuyo número ya se vio libre. */
  async function oldUncertain(): Promise<StoredPending> {
    const store = queue(LONG_AGO);
    const pending = await store.create(emissionPending());

    await store.record(pending, { error: { texto: 'socket hang up' }, hecho: 'sin-respuesta' });
    await store.record(pending, { hecho: 'numero-libre' });

    return pending;
  }

  const startDiscard = (id: string) => start(['pendientes', 'descartar', id, '--confirmar', '--json']);

  async function resultOf({ closed }: ReturnType<typeof start>) {
    const { code, stderr, stdout } = await closed;

    expect(stderr, 'falta el comando').not.toMatch(/comando desconocido|sobran argumentos|opción desconocida/);

    const { resultados } = JSON.parse(stdout) as {
      readonly resultados: ReadonlyArray<{ readonly cae: string | null; readonly resultado: string }>;
    };

    return { code, ...resultados[0]! };
  }

  /** La promesa, cuando ARCA recibió `times` consultas de un número, que contesta a los `answersMs`. */
  const holdQueries = (times: number, answersMs: number) =>
    new Promise<void>((received) => {
      server.respond((name, call) => {
        if (name !== 'FECompConsultar') {
          return undefined;
        }

        if (call === times) {
          received();
        }

        return answersMs;
      });
    });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(FAMILIES)(
    '$name: mientras otro espera la respuesta de ARCA no se descarta, y la venta termina con su CAE',
    async (family) => {
      const ANSWERS_MS = 12_000;
      const received = new Promise<void>((resolveReceived) => {
        server.respond((name) => {
          if (name !== family.operation) {
            return undefined;
          }

          resolveReceived();

          return ANSWERS_MS;
        });
      });
      const emission = start(family.args);

      await received;

      const id = rows()[0]!.id;

      expect(await resultOf(startDiscard(id))).toMatchObject({ cae: null, code: 1, resultado: 'sin-descartar' });
      // Sigue esperando: si no, no se probó nada.
      expect(emission.child.exitCode).toBeNull();
      expect(rows()).toMatchObject([{ estado: 'enviando' }]);

      expect((await emission.closed).code).toBe(0);
      expect(rows()).toMatchObject([{ cae: '75123456789012', estado: 'emitido' }]);
      expect(await resultOf(startDiscard(id))).toMatchObject({
        cae: '75123456789012',
        code: 0,
        resultado: 'ya-emitido',
      });
      expect(server.count(family.operation)).toBe(1);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si otro lo vuelve a mandar mientras se consulta, no se descarta', async () => {
    const pending = await oldUncertain();
    const asked = holdQueries(1, 2000);
    const discarding = startDiscard(pending.id);

    await Promise.race([asked, discarding.closed]);
    // Recién ahora sale de nuevo: ARCA contesta que el número está libre, pero la solicitud está viajando.
    await queue().take(pending, pending.solicitud!);

    expect(await resultOf(discarding)).toMatchObject({ code: 1, resultado: 'sin-descartar' });
    expect(rows()).toMatchObject([{ estado: 'enviando', intento: 2 }]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('dos a la vez: lo descarta uno solo, y el otro lo dice', async () => {
    const { id } = await oldUncertain();
    const asked = holdQueries(2, 2000);
    const both = [startDiscard(id), startDiscard(id)];

    await Promise.race([asked, ...both.map(({ closed }) => closed)]);

    const results = await Promise.all(both.map(resultOf));

    expect(results.map(({ resultado }) => resultado).sort()).toEqual(['descartado', 'sin-descartar']);
    expect(results.map(({ code }) => code).sort()).toEqual([0, 1]);
    expect(rows()).toMatchObject([{ estado: 'descartado', motivo: 'persona' }]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails(
    'está en ARCA y el proceso muere antes de guardar el comprobante: sigue en la cola y se recupera',
    async () => {
      const OTHER_CAE = '75123456789043';

      // Crea las bases.
      expect((await start(FAMILIES[0].args).closed).code).toBe(0);

      const { id } = await oldUncertain();
      const request = billingRequest();

      server.keep('FECAESolicitar', request.CbteDesde, { ...wsfeRow(request), CodAutorizacion: OTHER_CAE });

      const release = await holdPendings(file('datos', CUIT, 'testing', 'comprobantes.db'));
      const asked = holdQueries(1, 0);
      const { child, closed } = startDiscard(id);

      await Promise.race([asked, closed]);
      // Ya contestó la consulta: espera `comprobantes.db`.
      await pause(2000);
      child.kill('SIGKILL');
      await closed;
      await release();

      expect(rows()[1]).toMatchObject({ cae: null, estado: 'sin-confirmar', id });
      expect(await resultOf(startDiscard(id))).toMatchObject({ cae: OTHER_CAE, code: 0, resultado: 'ya-emitido' });
      expect(rows()[1]).toMatchObject({ cae: OTHER_CAE, estado: 'emitido' });
    },
  );
});
