import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { VERIFY_RECHECK_MS } from '../../../lib/time/times';
import { type ArcaLedger, LAST_NUMBER } from '../../../testing/arca-ledger';
import { writeArcaPreload } from '../../../testing/arca-preload';
import { type ArcaBehavior, type ArcaServer, PROXY_VARIABLES, startArcaServer } from '../../../testing/arca-server';
import { readPendingRows } from '../../../testing/pending-database';
import { removeFolder } from '../../../testing/remove-folder';

/**
 * El reintento con procesos de verdad, contra el ARCA falso que numera como el de verdad: `arcli` muere esperando a ARCA
 * y después lo reintentan otros procesos, que también mueren o corren a la vez. Primero el motor solo: cada proceso llama a
 * `retryPendings` del `dist/`. Al final, `arcli pendientes reintentar`. Los demás casos, en pending-retry.test.ts,
 * pending-retry.crash.test.ts y pendientes.reintentar.test.ts.
 */
const CLI = resolve('dist/cli/index.js');
const CUIT = '20111111112';
const HANG_MS = 60_000;
/** Pasado este tiempo, el envío anterior ya venció (`SENDING_EXPIRES_MS`). */
const LATER_MIN = 6;
const NEXT = LAST_NUMBER + 1;

const FAMILIES = [
  {
    args: ['fc', '-m', '1000', '--cs', '--cfinal', '--emitir', '--json'],
    emission: 'FECAESolicitar',
    lastNumber: 'FECompUltimoAutorizado',
    name: 'fc',
  },
  {
    args: [
      ...['fe', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
      ...['--item', 'Consultoría|1|1500', '--moneda', 'PES', '--emitir', '--json'],
    ],
    emission: 'FEXAuthorize',
    lastNumber: 'FEXGetLast_CMP',
    name: 'fe',
  },
] as const;

let directory = '';
let server: ArcaServer;
let ledger: ArcaLedger;
let children: ChildProcess[] = [];

const file = (...parts: string[]): string => join(directory, ...parts);
const rows = () => readPendingRows({ cuit: CUIT, dataDirectory: directory });

/** Reintenta todo lo que hay en la cola, `minutes` después. Avisa al confirmar y espera el permiso para seguir. */
const DRIVER = `
import { readFileSync } from 'node:fs';

const [directory, minutes] = process.argv.slice(2);
const load = (path) => import(new URL(path, ${JSON.stringify(`${pathToFileURL(resolve('dist')).href}/`)}));
const { ArcaBillingGateway } = await load('services/arca/arca-billing.gateway.js');
const { ArcaClientFactory } = await load('services/arca/arca-client.factory.js');
const { ArcaVoucherHistoryGateway } = await load('services/arca/arca-voucher-history.gateway.js');
const { openSqlitePendingStore, openSqliteVoucherRecordStore } = await load('services/data/index.js');
const { arcliConfigSchema } = await load('modules/config/config.schemas.js');
const { retryPendings } = await load('modules/pending/pending-retry.js');
const { VERIFY_RECHECK_MS } = await load('lib/time/times.js');

// Volver a mirar un número libre, sin esperar de verdad.
const wait = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...args) => wait(callback, ms === VERIFY_RECHECK_MS ? 0 : ms, ...args);

const config = arcliConfigSchema.parse(JSON.parse(readFileSync(directory + '/config.json', 'utf8')));
const clock = { now: () => new Date(Date.now() + Number(minutes) * 60_000) };
const context = {
  cert: readFileSync(config.cert.testing, 'utf8'),
  cuit: Number(config.cuit),
  key: readFileSync(config.key.testing, 'utf8'),
  production: false,
  ticketPath: directory + '/tickets-' + process.pid,
};
const factory = new ArcaClientFactory();
const client = factory.create({ context });
const exportation = factory.createExportGateway({ config, context, environment: 'testing' });
const notUsed = () => Promise.reject(new Error('Este test no lo consulta.'));
const common = { clock, cuit: config.cuit, dataDirectory: directory, environment: 'testing', version: '0.0.0-test' };
const store = openSqlitePendingStore({ ...common, onRecovered() {}, onTablesRestored() {} });
const results = await retryPendings(await store.list(), {
  clock,
  async confirm() {
    const allowed = new Promise((resolve) => process.once('message', resolve));

    process.send('confirmar');
    await allowed;

    return true;
  },
  gateways: {
    billing: new ArcaBillingGateway(client),
    exportation,
    fce: { getObligation: notUsed },
    fceRegistry: { getVoucherState: notUsed },
    history: new ArcaVoucherHistoryGateway(client),
    padron: { getTaxpayer: notUsed },
  },
  records: openSqliteVoucherRecordStore({ ...common, backups: { enabled: false } }),
  runtime: { config, cuit: Number(config.cuit), environment: 'testing', pointOfSale: 3 },
  store,
});

process.disconnect();
console.log(JSON.stringify(results.map((result) => result.reason ?? result.kind)));
`;

/** Lanza un proceso; `closed` da cómo terminó. A los `HANG_MS` se mata, y el test falla por el código `null`. */
function launch(args: readonly string[]) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ARCLI_CONFIG_DIR: directory,
    FORCE_COLOR: '0',
    HOME: directory,
    NO_UPDATE_NOTIFIER: '1',
    USERPROFILE: directory,
  };

  PROXY_VARIABLES.forEach((name) => delete env[name]);

  const child = spawn(process.execPath, ['--import', pathToFileURL(file('arca.mjs')).href, ...args], {
    env,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const read = { stderr: '', stdout: '' };
  const timer = setTimeout(() => child.kill('SIGKILL'), HANG_MS);

  children.push(child);

  for (const name of ['stdout', 'stderr'] as const) {
    child[name]!.setEncoding('utf8').on('data', (chunk: string) => (read[name] += chunk));
  }

  const closed = once(child, 'close').then(([code]) => {
    clearTimeout(timer);
    expect(existsSync(file('red.txt')) ? readFileSync(file('red.txt'), 'utf8') : '').toBe('');

    return { code: code as number | null, ...read };
  });

  return { child, closed };
}

/** Un reintento en otro proceso. `confirming`: ya consultó y está por mandar; `go` lo deja seguir. */
function startRetry(minutes: number) {
  const { child, closed } = launch([file('reintentar.mjs'), directory, String(minutes)]);
  const outcomes = closed.then(({ code, stderr, stdout }) => {
    expect(code, stderr).toBe(0);

    return JSON.parse(stdout) as string[];
  });

  // Quien no la espera se entera por `confirming`.
  outcomes.catch(() => undefined);

  return {
    child,
    closed,
    confirming: Promise.race([
      once(child, 'message'),
      outcomes.then((result) => {
        throw new Error(`Terminó sin confirmar: ${result.join(', ')}`);
      }),
    ]),
    go: () => void child.send('seguir'),
    outcomes,
  };
}

/** ARCA recibe la próxima emisión y contesta eso. La promesa, cuando llegó. */
function answerNext(emission: string, behavior: ArcaBehavior): Promise<void> {
  const next = server.count(emission) + 1;

  return new Promise((received) => {
    server.respond((operation, call) => {
      if (operation !== emission || call !== next) {
        return undefined;
      }

      received();

      return behavior;
    });
  });
}

/** `arcli` la manda y muere esperando a ARCA, que no la procesó: queda en la cola con su número. */
async function emitAndDie({ args, emission }: (typeof FAMILIES)[number]): Promise<void> {
  const received = answerNext(emission, 'cuelga');
  const { child, closed } = launch([CLI, ...args]);

  await Promise.race([
    received,
    closed.then(({ stderr }) => {
      throw new Error(`Terminó sin mandarla: ${stderr}`);
    }),
  ]);
  child.kill('SIGKILL');
  await closed;
  expect(rows().at(-1)).toMatchObject({ estado: 'enviando', numero: NEXT });
}

/** Una sola autorización en ARCA, y la fila cerrada con ese CAE. */
function expectIssuedOnce(): void {
  expect(ledger.authorizations.map(({ number }) => number)).toEqual([NEXT]);
  expect(rows()).toMatchObject([{ cae: ledger.authorizations[0]?.cae, estado: 'emitido', numero: NEXT }]);
}

beforeAll(() => {
  if (!existsSync(CLI)) {
    throw new Error('No está dist/cli/index.js: corré `bun run build` antes de `bun run test:e2e`.');
  }
});

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-reintentar-e2e-'));
  server = await startArcaServer({ redirect: false });
  ledger = server.useLedger();
  writeArcaPreload(directory, server);
  writeFileSync(file('reintentar.mjs'), DRIVER);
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
      verificarFce: false,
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
  await removeFolder(directory);
});

describe.each(FAMILIES)('$name: la primera emisión murió esperando a ARCA', (family) => {
  it('dos procesos la reintentan a la vez: la manda uno, y el otro dice que la emite otro ARCLI', async () => {
    await emitAndDie(family);

    const runs = [startRetry(LATER_MIN), startRetry(LATER_MIN)];

    // Los dos vieron el número libre.
    await Promise.all(runs.map(({ confirming }) => confirming));

    let release: () => void = () => undefined;
    const released = new Promise<void>((done) => {
      release = done;
    });
    const before = server.count(family.emission);

    // ARCA contesta recién cuando el otro terminó, o si también manda.
    server.respond((operation, call) => {
      if (operation !== family.emission) {
        return undefined;
      }

      if (call > before + 1) {
        release();
      }

      return { demora: released };
    });
    runs.forEach(({ go }) => go());
    void Promise.race(runs.map(({ closed }) => closed)).then(release);

    const outcomes = await Promise.all(runs.map(({ outcomes: ended }) => ended));

    expect(server.count(family.emission) - before, 'envíos').toBe(1);
    expect(outcomes.flat().toSorted()).toEqual(['emitido', 'otro-arcli-lo-emite']);
    expectIssuedOnce();
  });

  it.each([
    { arrives: false, name: 'que no la recibió', outcome: 'emitido' },
    { arrives: true, name: 'que la procesa después', outcome: 'ya-emitido' },
  ])(
    'el reintento también muere esperando a ARCA, $name: el siguiente termina con una',
    async ({ arrives, outcome }) => {
      await emitAndDie(family);

      let arrive: () => void = () => undefined;
      const arrived = new Promise<void>((done) => {
        arrive = done;
      });
      const dying = startRetry(LATER_MIN);

      await dying.confirming;

      const received = answerNext(family.emission, arrives ? { demora: arrived } : 'cuelga');

      dying.go();
      await received;
      dying.child.kill('SIGKILL');
      await dying.closed;
      expect(rows()).toMatchObject([{ estado: 'enviando', numero: NEXT }]);
      expect(ledger.authorizations).toEqual([]);

      const next = startRetry(2 * LATER_MIN);

      // Ya consultó y vio el número libre: recién ahora ARCA procesa la del que murió.
      await next.confirming;
      arrive();
      await expect.poll(() => ledger.authorizations.length).toBe(arrives ? 1 : 0);
      next.go();

      const outcomes = await next.outcomes;

      expectIssuedOnce();
      expect(outcomes).toEqual([outcome]);
    },
  );
});

describe('arcli pendientes reintentar', () => {
  /** Entre señales que cuentan por separado (`REPEATED_SIGNAL_MS`). */
  const SIGNAL_MS = 700;

  interface RetryJson {
    readonly resultados: ReadonlyArray<{ readonly motivo: string | null; readonly resultado: string }>;
  }

  /** El comando, con el reloj `LATER_MIN` adelante y sin esperar de verdad para volver a mirar un número libre. */
  function startCommand(...args: readonly string[]) {
    writeFileSync(
      file('reloj.mjs'),
      `const { Date: RealDate, setTimeout: wait } = globalThis;
const now = () => RealDate.now() + ${LATER_MIN * 60_000};

globalThis.Date = class extends RealDate {
  constructor(...parts) {
    super(...(parts.length > 0 ? parts : [now()]));
  }

  static now() {
    return now();
  }
};
globalThis.setTimeout = Object.assign(
  (callback, ms, ...rest) => wait(callback, ms === ${VERIFY_RECHECK_MS} ? 0 : ms, ...rest),
  wait,
);
`,
    );

    const { child, closed } = launch([
      ...['--import', pathToFileURL(file('reloj.mjs')).href],
      ...[CLI, 'pendientes', 'reintentar', '--json', ...args],
    ]);
    const outcome = closed.then(({ code, stderr, stdout }) => {
      expect(stderr, 'falta el comando').not.toMatch(/comando desconocido|sobran argumentos|opción desconocida/);

      const { resultados } = JSON.parse(stdout) as RetryJson;

      return { code, outcomes: resultados.map(({ motivo, resultado }) => motivo ?? resultado) };
    });

    // Quien espera otra cosa antes se entera por ahí.
    outcome.catch(() => undefined);

    return { child, closed, outcome };
  }

  /** ARCA contesta la próxima emisión recién con `answer`. `received`, cuando le llegó. */
  function holdNext(emission: string) {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((done) => {
      answer = done;
    });

    return { answer, received: answerNext(emission, { demora: answered }) };
  }

  /** Espera `step`; si el proceso termina antes, el error es el suyo. */
  const before = (step: Promise<unknown>, { outcome }: ReturnType<typeof startCommand>) =>
    Promise.race([
      step,
      outcome.then(({ outcomes }) => {
        throw new Error(`Terminó antes: ${outcomes.join(', ')}`);
      }),
    ]);

  it.each(FAMILIES)('$name: dos a la vez dan una sola autorización, y el otro lo dice', async (family) => {
    await emitAndDie(family);

    const sentBefore = server.count(family.emission);
    const askedBefore = server.count(family.lastNumber);
    let bothAsked: () => void = () => undefined;
    const asked = new Promise<void>((done) => {
      bothAsked = done;
    });

    // Los dos vieron el número libre y están por mandarlo: recién ahí ARCA les contesta el último autorizado.
    server.respond((operation, call) => {
      if (operation !== family.lastNumber) {
        return undefined;
      }

      if (call >= askedBefore + 2) {
        bothAsked();
      }

      return { demora: asked };
    });

    const runs = [startCommand('--emitir'), startCommand('--emitir')];

    await before(before(asked, runs[0]!), runs[1]!);

    const results = await Promise.all(runs.map(({ outcome }) => outcome));

    expect(server.count(family.emission) - sentBefore, 'envíos').toBe(1);
    // Gana cualquiera de los dos. El otro, según cuándo lo mire: todavía se está mandando (sale con 1) o ya salió (con 0).
    expect(results.filter(({ outcomes }) => outcomes[0] === 'emitido')).toEqual([{ code: 0, outcomes: ['emitido'] }]);
    expect([
      { code: 1, outcomes: ['otro-arcli-lo-emite'] },
      { code: 0, outcomes: ['ya-emitido'] },
    ]).toContainEqual(results.find(({ outcomes }) => outcomes[0] !== 'emitido'));
    expectIssuedOnce();
  });

  it.each(FAMILIES)('$name: sin terminal y sin --emitir no manda nada', async (family) => {
    await emitAndDie(family);

    const sentBefore = server.count(family.emission);
    const { code, outcomes } = await startCommand().outcome;

    expect(outcomes).toHaveLength(1);
    expect(code).toBe(1);
    expect(server.count(family.emission)).toBe(sentBefore);
    expect(ledger.authorizations).toEqual([]);
  });

  // En Windows `child.kill` mata sin avisar.
  describe.skipIf(process.platform === 'win32')('Ctrl+C esperando a ARCA', () => {
    it('con uno espera ese comprobante, no manda los que siguen y dice cómo quedó cada uno', async () => {
      const [fc, fe] = FAMILIES;

      await emitAndDie(fc);
      await emitAndDie(fe);

      const { answer, received } = holdNext(fc.emission);
      const sentBefore = server.count(fe.emission);
      const retrying = startCommand('--emitir');

      await before(received, retrying);
      retrying.child.kill('SIGINT');
      await pause(SIGNAL_MS);
      answer();

      expect(await retrying.outcome).toEqual({ code: 1, outcomes: ['emitido', 'cancelado'] });
      expect(server.count(fe.emission)).toBe(sentBefore);
      expect(ledger.authorizations).toMatchObject([{ number: NEXT, type: 11 }]);
      expect(rows().map(({ estado }) => estado)).toEqual(['emitido', 'sin-confirmar']);
    });

    it('con dos deja de esperar, y sigue sin confirmar con su número', async () => {
      const [fc] = FAMILIES;

      await emitAndDie(fc);

      const received = answerNext(fc.emission, 'cuelga');
      const retrying = startCommand('--emitir');

      await before(received, retrying);
      retrying.child.kill('SIGINT');
      await pause(SIGNAL_MS);
      retrying.child.kill('SIGINT');

      const cutAt = performance.now();

      // Dice lo que se sabe y termina por la señal, como una emisión común: 130 en una shell.
      expect(await retrying.outcome).toEqual({ code: null, outcomes: ['sin-confirmar'] });
      expect(retrying.child.signalCode).toBe('SIGINT');
      expect(performance.now() - cutAt).toBeLessThan(5000);
      expect(rows()).toMatchObject([{ estado: 'sin-confirmar', numero: NEXT }]);
      expect(ledger.authorizations).toEqual([]);
    });
  });
});
