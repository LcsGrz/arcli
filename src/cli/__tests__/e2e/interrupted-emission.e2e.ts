import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createSelfSignedCertificate,
  OPENSSL_WARM_UP_TIMEOUT_MS,
  removeSelfSignedCertificates,
} from '../../../lib/security/__tests__/self-signed-certificate';
import { PDF_PLUGIN_LOCK_FOLDER, PDF_PLUGIN_VERSION } from '../../../services/pdf/pdf-plugin';
import { at } from '../../../testing/indices';

/**
 * ARQ-11: el `arcli` compilado, interrumpido con señales de verdad mientras ARCA (falso, sin red) no contesta. La
 * llamada que se demora avisa con un archivo que ya le llegó, y contesta cuando aparece otro: nada depende de la
 * velocidad. En Windows `child.kill` mata sin avisar: ahí la lógica la cubre `interrupted-emission.test.ts`.
 *
 * Ningún proceso queda vivo: cada uno se mata a los `HANG_MS` (y el test falla) y otra vez al terminar el test.
 */
const CLI = resolve('dist/cli/index.js');
const CUIT = '20409509763';
const HEALTHY_DAYS = 365;
const HANG_MS = 15_000;
/** Hasta que ARCA recibe la llamada: un lote de 200 guarda cada comprobante en el disco antes de seguir. */
const ARRIVAL_MS = 60_000;
/** Entre señales que cuentan por separado (`REPEATED_SIGNAL_MS`). */
const SIGNAL_MS = 700;
/** Para que el proceso atienda una señal antes de la siguiente: dos iguales pendientes son una. */
const REPEATED_MS = 20;

interface Interrupted {
  readonly code: number | null;
  readonly killed: boolean;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
  readonly stdout: string;
}

interface RunOptions {
  /** ARCA contesta después de las señales. Sin esto no contesta nunca. */
  readonly answers?: boolean;
  readonly closeStdout?: boolean;
  /** La llamada que se demora, y cuál (desde 1). También un paso del PDF (`writePdfPlugin`). */
  readonly hold: readonly [method: string, call: number];
  /** El lector de stdout no lee nada hasta después de las señales. */
  readonly lateReader?: boolean;
  /** Por `npm exec`, con cada señal al grupo, como Ctrl+C en una terminal. */
  readonly npx?: boolean;
  readonly preloads?: readonly string[];
  readonly signalMs?: number;
  readonly signals: readonly NodeJS.Signals[];
}

let directory = '';
let running: { readonly child: ChildProcess; readonly group: boolean } | undefined;

const file = (name: string): string => join(directory, name);

const plain = (text: string): string => text.replace(/[│┃║╏╎┊▎\s]+/g, ' ');

function writePreload(name: string, source: string): string {
  writeFileSync(file(name), source);

  return pathToFileURL(file(name)).href;
}

/** Nada sale a la red: cada intento falla y queda anotado en `red.txt`. */
function blockNetwork(): string {
  return writePreload(
    'red.mjs',
    `import { appendFileSync } from 'node:fs';
     import dns from 'node:dns';
     import { syncBuiltinESMExports } from 'node:module';
     import net from 'node:net';
     const block = (target, name) => {
       target[name] = () => {
         appendFileSync(${JSON.stringify(file('red.txt'))}, name + '\\n');
         throw new Error('Este test no puede usar la red: ' + name);
       };
     };
     block(net.Socket.prototype, 'connect');
     for (const target of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
       for (const name of Object.getOwnPropertyNames(target)) {
         if (/^(lookup|resolve|reverse)/.test(name)) block(target, name);
       }
     }
     syncBuiltinESMExports();`,
  );
}

/** WSFE y WSFEX falsos. Lo enviado queda en `enviados.txt`; la llamada demorada, en `llego`, hasta que exista `seguir`. */
function fakeArca([method, call]: RunOptions['hold']): string {
  const dist = (path: string): string => JSON.stringify(pathToFileURL(resolve('dist/services/arca', path)).href);

  return writePreload(
    'arca.mjs',
    `import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
     import { setTimeout } from 'node:timers/promises';
     import { ArcaBillingGateway } from ${dist('arca-billing.gateway.js')};
     import { ArcaExportGateway } from ${dist('arca-export.gateway.js')};
     import { readExportAnswer } from ${dist('authorization-answer.js')};
     let calls = 0;
     const hold = async (name) => {
       if (name !== ${JSON.stringify(method)} || (calls += 1) !== ${call}) return;
       writeFileSync(${JSON.stringify(file('llego'))}, '');
       while (!existsSync(${JSON.stringify(file('seguir'))})) await setTimeout(10);
     };
     const note = (number) => appendFileSync(${JSON.stringify(file('enviados.txt'))}, number + '\\n');
     let number = 41;
     ArcaBillingGateway.prototype.getNextVoucherNumber = async () => {
       await hold('getNextVoucherNumber');
       return number + 1;
     };
     const { createVoucher } = ArcaBillingGateway.prototype;
     ArcaBillingGateway.prototype.createVoucher = async () => {
       number += 1;
       note(number);
       await hold('createVoucher');
       const answer = { cae: '75123456789012', caeFchVto: '20991231', response: { FeDetResp: { FECAEDetResponse: [
         { CbteDesde: number, CbteHasta: number, Resultado: 'A' },
       ] } } };
       return createVoucher.call({ arca: { electronicBillingService: { createVoucher: async () => answer } } });
     };
     const answers = {
       getActivities: [{ id: 620100, name: 'SERVICIOS' }], getCurrencies: [{ code: 'DOL', name: 'Dolar' }],
       getDestinationCountries: [{ code: 212, name: 'ESTADOS UNIDOS' }],
       getDestinationCountryCuits: [{ countryName: 'ESTADOS UNIDOS - Persona Juridica', cuit: 55000002126 }],
       getIncoterms: [], getLanguages: [{ id: 1, name: 'Espanol' }], getLastRequestId: 7, getLastVoucherNumber: 8,
       getQuotations: [], getUnits: [{ id: 7, name: 'unidades' }],
     };
     for (const [name, answer] of Object.entries(answers)) {
       ArcaExportGateway.prototype[name] = async () => { await hold(name); return answer; };
     }
     ArcaExportGateway.prototype.authorize = async (payload) => {
       note(payload.Cbte_nro);
       await hold('authorize');
       return readExportAnswer({ FEXAuthorizeResult: {
         FEXErr: { ErrCode: 0, ErrMsg: '' }, FEXEvents: { EventCode: 0, EventMsg: '' },
         FEXResultAuth: {
           Cae: '75123456789012', Cbte_nro: payload.Cbte_nro, Cbte_tipo: payload.Cbte_Tipo, Cuit: ${CUIT},
           Fch_cbte: payload.Fecha_cbte, Fch_venc_Cae: '20991231', Id: payload.Id, Motivos_Obs: '',
           Punto_vta: payload.Punto_vta, Reproceso: 'N', Resultado: 'A',
         },
       } });
     };`,
  );
}

/**
 * Un plugin falso con lo que hace el de verdad (puppeteer 25) con las señales: abre un navegador (acá, un Node que no
 * hace nada) en otro grupo de procesos, con SIGINT lo cierra y sale con 130, y con SIGTERM y al salir lo cierra, lo
 * abran con las opciones que lo abran. Es otra instancia, la del SDK, y no se le puede reemplazar nada. Se demora al abrirlo (`navegador`), al generar (`pdf`) o no termina nunca (`colgado`).
 */
function writePdfPlugin([step, call]: RunOptions['hold']): void {
  const modules = join(directory, 'plugins', 'pdf', 'node_modules');

  // Como lo deja `arcli pdf instalar`, con el lockfile de arcli al lado.
  cpSync(PDF_PLUGIN_LOCK_FOLDER, join(directory, 'plugins', 'pdf'), { recursive: true });
  const write = (name: string, version: string, source: string): void => {
    mkdirSync(join(modules, name), { recursive: true });
    writeFileSync(join(modules, name, 'package.json'), JSON.stringify({ main: 'index.js', name, version }));
    writeFileSync(join(modules, name, 'index.js'), source);
  };

  write(
    '@arcasdk/pdf/node_modules/puppeteer',
    '25.0.2',
    `const { spawn } = require('node:child_process');
     const { appendFileSync, existsSync, writeFileSync } = require('node:fs');
     const { setTimeout } = require('node:timers/promises');
     let calls = 0;
     const hold = async (name) => {
       if (name !== ${JSON.stringify(step)} || (calls += 1) !== ${call}) return;
       writeFileSync(${JSON.stringify(file('llego'))}, '');
       while (!existsSync(${JSON.stringify(file('seguir'))})) await setTimeout(10);
     };
     module.exports = Object.freeze({ hold, default: Object.freeze({
       launch: async () => {
         const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
         appendFileSync(${JSON.stringify(file('navegadores.txt'))}, child.pid + '\\n');
         const kill = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
         const onSigint = () => { kill(); process.exit(130); };
         process.on('exit', kill);
         process.on('SIGINT', onSigint).on('SIGTERM', kill);
         const died = new Promise((_resolve, reject) => child.once('exit', () => {
           process.off('exit', kill).off('SIGINT', onSigint).off('SIGTERM', kill);
           reject(new Error('se cerró el navegador'));
         }));
         died.catch(() => {});
         await Promise.race([died, hold('navegador')]);
         return { close: () => { kill(); return died.catch(() => {}); }, died };
       },
     }) });`,
  );
  write(
    '@arcasdk/pdf',
    PDF_PLUGIN_VERSION,
    `const puppeteer = require('puppeteer');
     exports.InvoicePdfGenerator = class {
       async generate() {
         const browser = await puppeteer.default.launch({ headless: true });
         try {
           await puppeteer.hold('colgado');
           await Promise.race([browser.died, puppeteer.hold('pdf')]);
           return Buffer.from('%PDF');
         } finally {
           await browser.close();
         }
       }
     };`,
  );
}

/** Los navegadores que siguen vivos: ninguno tiene que quedar. */
function aliveBrowsers(): number[] {
  return (existsSync(file('navegadores.txt')) ? readFileSync(file('navegadores.txt'), 'utf8').trim().split('\n') : [])
    .map(Number)
    .filter((pid) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    });
}

/**
 * Anota en `senales.txt` cada señal que `arcli` ya atendió: sus listeners corren adentro de `process.emit`. Así el test
 * espera a que la atienda antes de que ARCA conteste. Sin eso, con la máquina cargada, la respuesta puede procesarse
 * antes que la señal: el ARCA falso no pasa por la red, y sin un turno de I/O entre la respuesta y el pedido siguiente,
 * el lote envía el 3.º antes de ver la señal (en CI de macOS salió [42, 43, 44]).
 */
function noteSignals(): string {
  return writePreload(
    'senales.mjs',
    `import { appendFileSync } from 'node:fs';
     const { emit } = process;
     process.emit = function (event, ...args) {
       const handled = emit.call(this, event, ...args);
       if (event === 'SIGINT' || event === 'SIGTERM') appendFileSync(${JSON.stringify(file('senales.txt'))}, event + '\\n');
       return handled;
     };`,
  );
}

const handledSignals = (): number =>
  existsSync(file('senales.txt')) ? readFileSync(file('senales.txt'), 'utf8').trim().split('\n').length : 0;

/** Deja en `salida.txt` con qué código salió `arcli`. Si lo mata una señal no queda nada. */
function noteExit(): string {
  return writePreload(
    'salida.mjs',
    `import { writeFileSync } from 'node:fs';
     process.on('exit', (code) => writeFileSync(${JSON.stringify(file('salida.txt'))}, String(code)));`,
  );
}

/** Una terminal, para que el spinner se muestre y esconda el cursor. */
function fakeTerminal(): string {
  return writePreload(
    'terminal.mjs',
    `import { clearLine, cursorTo, moveCursor } from 'node:readline';
     delete process.env.CI;
     process.env.TERM = 'xterm';
     for (const stream of [process.stdout, process.stderr]) {
       Object.assign(stream, {
         clearLine: (...args) => clearLine(stream, ...args), columns: 120, cursorTo: (...args) => cursorTo(stream, ...args),
         getColorDepth: () => 1, getWindowSize: () => [120, 60], hasColors: () => false, isTTY: true,
         moveCursor: (...args) => moveCursor(stream, ...args), rows: 60,
       });
     }`,
  );
}

async function waitFor(done: () => boolean, what: string, limitMs = HANG_MS): Promise<void> {
  for (const deadline = Date.now() + limitMs; !done();) {
    if (Date.now() > deadline) {
      throw new Error(`No pasó: ${what}`);
    }

    await pause(10);
  }
}

/** Con `npx`, el grupo entero aunque npm ya haya terminado: si no, quedaría vivo el `arcli` que lanzó. */
function killRunning(): void {
  if (running?.group && running.child.pid) {
    try {
      process.kill(-running.child.pid, 'SIGKILL');
    } catch {
      // Ya no queda nadie en el grupo.
    }
  } else if (running?.child.exitCode === null && running.child.signalCode === null) {
    running.child.kill('SIGKILL');
  }
}

/** Corre `arcli`, espera a que ARCA reciba la llamada que se demora y manda las señales. */
async function run(args: readonly string[], options: RunOptions): Promise<Interrupted> {
  if (/^(colgado|navegador|pdf)$/.test(options.hold[0])) {
    writePdfPlugin(options.hold);
  }

  const preloads = [blockNetwork(), noteSignals(), fakeArca(options.hold), ...(options.preloads ?? [])];
  const node = [...preloads.flatMap((preload) => ['--import', preload]), CLI, ...args];
  const [command, commandArgs] = options.npx
    ? ['npm', ['exec', '--offline', '-c', [process.execPath, ...node].map((part) => `'${part}'`).join(' ')]]
    : [process.execPath, node];
  const child = spawn(command, commandArgs, {
    detached: Boolean(options.npx),
    env: {
      ...process.env,
      ARCLI_CONFIG_DIR: directory,
      FORCE_COLOR: '0',
      HOME: directory,
      NO_UPDATE_NOTIFIER: '1',
      USERPROFILE: directory,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const read = { stderr: '', stdout: '' };
  const closed = once(child, 'close') as Promise<[number | null, NodeJS.Signals | null]>;
  let killed = false;

  running = { child, group: Boolean(options.npx) };

  const listen = (name: 'stderr' | 'stdout') =>
    child[name].setEncoding('utf8').on('data', (chunk: string) => (read[name] += chunk));

  listen('stderr');

  if (!options.lateReader) {
    listen('stdout');
  }

  if (options.closeStdout) {
    child.stdout.destroy();
  }

  await waitFor(() => existsSync(file('llego')) || child.exitCode !== null, 'la llamada a ARCA', ARRIVAL_MS);

  for (const signal of options.signals) {
    if (options.npx) {
      process.kill(-(child.pid ?? 0), signal);
    } else {
      child.kill(signal);
    }

    await pause(options.signalMs ?? SIGNAL_MS);
  }

  if (options.answers) {
    // ARCA contesta recién con la señal atendida: dos casi juntas pueden llegar como una sola.
    if (options.signals.length > 0) {
      await waitFor(() => handledSignals() > 0 || child.exitCode !== null, 'que arcli atienda la señal');
    }

    writeFileSync(file('seguir'), '');
  }

  if (options.lateReader) {
    listen('stdout');
  }

  const timer = setTimeout(() => {
    killed = true;
    killRunning();
  }, HANG_MS);
  const [code, signal] = await closed;

  clearTimeout(timer);

  if (existsSync(file('red.txt'))) {
    throw new Error(`Intentó usar la red: ${readFileSync(file('red.txt'), 'utf8').trim()}`);
  }

  return { code, killed, signal, ...read };
}

const sent = (): string[] =>
  existsSync(file('enviados.txt')) ? readFileSync(file('enviados.txt'), 'utf8').trim().split('\n') : [];

/** Como corta hoy una señal: por ella, o con 130. */
const cutBySignal = ({ code, killed, signal }: Interrupted): boolean =>
  !killed && (code === 130 || signal === 'SIGINT');

const INVOICE = ['fc', '-m', '1000', '--cs', '--cfinal', '--emitir'];
const EXPORT_INVOICE = [
  ...['fe', '-m', '1500', '--cm', '1000', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St'],
  ...['--pais-destino', '212', '--cuit-pais', '55000002126', '--emitir'],
];
const batch = (): string[] => ['fc', '--cargar', file('lote.json'), '--emitir'];

beforeAll(() => {
  if (!existsSync(CLI)) {
    throw new Error('No está dist/cli/index.js: corré `bun run build` antes de `bun run test:e2e`.');
  }

  createSelfSignedCertificate(HEALTHY_DAYS);
}, OPENSSL_WARM_UP_TIMEOUT_MS);

afterAll(removeSelfSignedCertificates);

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-interrupted-'));

  const { certPath, keyPath } = createSelfSignedCertificate(HEALTHY_DAYS);
  const item = {
    concepto: 'servicios',
    ivaReceptor: 'consumidor-final',
    montoTotal: 1000,
    tipoDocumento: 'consumidor-final',
  };

  writeFileSync(
    file('config.json'),
    JSON.stringify({
      cert: { testing: certPath },
      cuit: CUIT,
      emisor: { domicilio: 'Calle 1', inicioActividades: '20200101', razonSocial: 'Prueba' },
      key: { testing: keyPath },
      pdf: 'nunca',
      pdfNavegador: process.execPath,
      puntoVentaPorDefecto: 3,
    }),
  );
  writeFileSync(file('lote.json'), JSON.stringify([item, item, item]));
});

afterEach(() => {
  killRunning();
  aliveBrowsers().forEach((pid) => {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Terminó entre que se miró y ahora (en CI de macOS, ESRCH): ya no queda.
    }
  });
  running = undefined;
  rmSync(directory, { force: true, recursive: true });
});

describe.skipIf(process.platform === 'win32')('un lote interrumpido en el 2.º', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)(
    'una señal (%s), --json: 2 CAE, el 3.º sin procesar y exit 1',
    async (signal) => {
      const result = await run([...batch(), '--json'], {
        answers: true,
        hold: ['createVoucher', 2],
        signals: [signal],
      });

      expect(sent()).toEqual(['42', '43']);
      expect(result).toMatchObject({ code: 1, killed: false, signal: null });
      expect((JSON.parse(result.stdout) as Array<{ numero: number }>).map(({ numero }) => numero)).toEqual([42, 43]);
      expect(JSON.parse(result.stderr)).toMatchObject({
        codigo: 'BATCH_EMISSION_ERROR',
        detalles: { codigoCausa: 'CANCELLED', procesados: 2, sinProcesar: [3], total: 3 },
      });
    },
  );

  it('dos señales casi juntas son una: los 2 CAE y el 3.º sin procesar', async () => {
    const result = await run([...batch(), '--json'], {
      answers: true,
      hold: ['createVoucher', 2],
      signalMs: REPEATED_MS,
      signals: ['SIGINT', 'SIGINT'],
    });

    expect(sent()).toEqual(['42', '43']);
    expect(result).toMatchObject({ code: 1, killed: false, signal: null });
    expect(JSON.parse(result.stdout)).toHaveLength(2);
    expect(JSON.parse(result.stderr)).toMatchObject({ detalles: { codigoCausa: 'CANCELLED', sinProcesar: [3] } });
  });

  it('por npm exec, un Ctrl+C (que llega dos veces): los 2 CAE y el 3.º sin procesar', async () => {
    const result = await run([...batch(), '--json'], {
      answers: true,
      hold: ['createVoucher', 2],
      npx: true,
      signals: ['SIGINT'],
    });

    expect(sent()).toEqual(['42', '43']);
    expect(result.killed).toBe(false);
    expect(JSON.parse(result.stdout)).toHaveLength(2);
    expect(result.stderr).toContain('"codigoCausa": "CANCELLED"');
    expect(result.stderr).not.toContain('EMISSION_UNCERTAIN');
  });

  it('una señal, en texto: los 2 CAE y qué falta', async () => {
    const result = await run(batch(), { answers: true, hold: ['createVoucher', 2], signals: ['SIGINT'] });

    expect(sent()).toEqual(['42', '43']);
    expect(result).toMatchObject({ code: 1, killed: false, signal: null });
    expect(result.stdout.match(/75123456789012/g)).toHaveLength(2);
    expect(plain(result.stderr)).toContain('Sin procesar: #3.');
  });

  it('dos señales: el CAE del 1.º, el 2.º sin confirmar y corta por la señal, sin esperar a ARCA', async () => {
    const result = await run([...batch(), '--json'], {
      hold: ['createVoucher', 2],
      signals: ['SIGINT', 'SIGINT'],
    });

    expect(sent()).toEqual(['42', '43']);
    expect(result.stdout).toContain('75123456789012');
    expect(JSON.parse(result.stdout)).toMatchObject([{ cae: '75123456789012', numero: 42 }]);
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'BATCH_EMISSION_ERROR',
      detalles: { procesados: 1, sinConfirmar: 2, sinProcesar: [3], total: 3 },
    });
    expect(result.stderr).not.toMatch(/no se (emitió|envió)/i);
    expect(cutBySignal(result)).toBe(true);
  });

  it('muchas señales seguidas: lo mismo, un solo documento por salida', async () => {
    const result = await run([...batch(), '--json'], {
      hold: ['createVoucher', 2],
      signals: ['SIGINT', 'SIGINT', 'SIGINT', 'SIGINT'],
    });

    expect(sent()).toEqual(['42', '43']);
    expect(result.stdout).toContain('75123456789012');
    expect(JSON.parse(result.stdout)).toHaveLength(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ detalles: { sinConfirmar: 2, sinProcesar: [3] } });
    expect(cutBySignal(result)).toBe(true);
  });

  it('una señal en el último: los 3 CAE y exit 0', async () => {
    const result = await run([...batch(), '--json'], {
      answers: true,
      hold: ['createVoucher', 3],
      signals: ['SIGINT'],
    });

    expect(sent()).toEqual(['42', '43', '44']);
    expect(result).toMatchObject({ code: 0, killed: false, signal: null });
    expect(JSON.parse(result.stdout)).toHaveLength(3);
  });

  it('una señal al pedir el número del 2.º: el CAE del 1.º, y el 2.º no se envía', async () => {
    const result = await run([...batch(), '--json'], {
      answers: true,
      hold: ['getNextVoucherNumber', 2],
      signals: ['SIGINT'],
    });

    expect(sent()).toEqual(['42']);
    expect(result).toMatchObject({ code: 1, killed: false, signal: null });
    expect(JSON.parse(result.stdout)).toHaveLength(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ detalles: { procesados: 1, sinProcesar: [2, 3] } });
  });

  it('con stdout cerrado, el error igual sale con lo procesado', async () => {
    const result = await run(batch(), {
      answers: true,
      closeStdout: true,
      hold: ['createVoucher', 2],
      signals: ['SIGINT'],
    });

    expect(sent()).toEqual(['42', '43']);
    expect(result).toMatchObject({ code: 1, killed: false, signal: null });
    expect(plain(result.stderr)).toContain('Procesados: 2 de 3.');
  });
});

describe.skipIf(process.platform === 'win32')('un comprobante interrumpido', () => {
  // No quedó nada pendiente: el exit code de siempre.
  it('una señal y ARCA contesta: avisa, espera y muestra el CAE', async () => {
    const result = await run(INVOICE, { answers: true, hold: ['createVoucher', 1], signals: ['SIGINT'] });

    expect(sent()).toEqual(['42']);
    expect(result).toMatchObject({ code: 0, killed: false, signal: null });
    expect(result.stdout).toContain('75123456789012');
    expect(result.stdout + result.stderr).toMatch(/esper/i);
  });

  it.each([
    ['fc', INVOICE, 'createVoucher', '42', 'arcli consultar fc 42 --pv 3 --testing'],
    ['fe', EXPORT_INVOICE, 'authorize', '9', 'arcli consultar fe 9 --pv 3 --testing'],
  ] as const)(
    'dos señales (%s): dice que no se sabe, con qué verificarlo, y corta',
    async (_name, args, method, number, verify) => {
      const result = await run([...args, '--json'], { hold: [method, 1], signals: ['SIGINT', 'SIGINT'] });

      expect(sent()).toEqual([number]);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('EMISSION_UNCERTAIN');
      expect(JSON.parse(result.stderr)).toMatchObject({
        codigo: 'EMISSION_UNCERTAIN',
        sugerencia: expect.stringContaining(verify),
      });
      expect(cutBySignal(result)).toBe(true);
    },
  );
});

describe.skipIf(process.platform === 'win32')('sin nada enviado, una señal corta como siempre', () => {
  it.each([
    ['al pedir el número', INVOICE, 'getNextVoucherNumber'],
    ['al pedir el número del 1.º de un lote', undefined, 'getNextVoucherNumber'],
    ['consultando WSFEX', EXPORT_INVOICE, 'getLastVoucherNumber'],
  ] as const)('%s', async (_name, args, method) => {
    const result = await run(args ?? batch(), { hold: [method, 1], signals: ['SIGINT'] });

    expect(cutBySignal(result)).toBe(true);
    expect(sent()).toEqual([]);
    expect(result).toMatchObject({ stderr: '', stdout: '' });
  });

  it('SIGTERM también', async () => {
    const result = await run(INVOICE, { hold: ['getNextVoucherNumber', 1], signals: ['SIGTERM'] });

    expect(result).toMatchObject({ killed: false, signal: 'SIGTERM', stderr: '', stdout: '' });
    expect(sent()).toEqual([]);
  });
});

describe.skipIf(process.platform === 'win32')('mientras se genera el PDF', () => {
  const CUT = { error: { codigo: 'PDF_GENERATION_ERROR', mensaje: 'Se cortó antes de generar el PDF.' } };

  it.each([
    ['generando', 'pdf', 'SIGINT', INVOICE],
    ['generando', 'pdf', 'SIGTERM', INVOICE],
    ['abriendo el navegador', 'navegador', 'SIGINT', INVOICE],
    ['abriendo el navegador', 'navegador', 'SIGTERM', INVOICE],
    ['la E', 'pdf', 'SIGINT', EXPORT_INVOICE],
  ] as const)('%s (%s, %s): el CAE con pdf.error, exit 0 y sin navegadores', async (_name, step, signal, args) => {
    const result = await run([...args, '--pdf', '--json'], { hold: [step, 1], signals: [signal] });

    expect(JSON.parse(result.stdout)).toMatchObject({ cae: '75123456789012', pdf: CUT });
    expect(result).toMatchObject({ code: 0, killed: false, signal: null, stderr: '' });
    await waitFor(() => aliveBrowsers().length === 0, 'que se cierre el navegador');
  });

  it('en texto: el CAE, el aviso y el cursor', async () => {
    const result = await run([...INVOICE, '--pdf'], {
      hold: ['pdf', 1],
      preloads: [fakeTerminal()],
      signals: ['SIGINT'],
    });

    expect(result.stdout.match(/75123456789012/g)).toHaveLength(1);
    expect(plain(result.stdout)).toContain('Se cortó antes de generar el PDF.');
    // eslint-disable-next-line no-control-regex
    expect((result.stdout + result.stderr).match(/\u001B\[\?25[hl]/g)?.at(-1)).toBe('\u001B[?25h');
    expect(result).toMatchObject({ code: 0, killed: false, signal: null });
  });

  it('un lote en el 2.º: el 1.º con su archivo y los otros dos con error', async () => {
    const result = await run([...batch(), '--pdf', '--json'], { hold: ['pdf', 2], signals: ['SIGINT'] });
    const items = JSON.parse(result.stdout) as Array<{ pdf: { ruta?: string } }>;

    expect(items).toMatchObject([{ pdf: { ruta: expect.any(String) } }, { pdf: CUT }, { pdf: CUT }]);
    expect(existsSync(at(items, 0).pdf.ruta ?? '')).toBe(true);
    expect(result).toMatchObject({ code: 0, killed: false, signal: null, stderr: '' });
    await waitFor(() => aliveBrowsers().length === 0, 'que se cierre el navegador');
  });

  it('dos señales casi juntas son una: exit 0', async () => {
    const result = await run([...INVOICE, '--pdf', '--json'], {
      hold: ['pdf', 1],
      signalMs: REPEATED_MS,
      signals: ['SIGINT', 'SIGINT'],
    });

    expect(JSON.parse(result.stdout)).toMatchObject({ cae: '75123456789012', pdf: CUT });
    expect(result).toMatchObject({ code: 0, killed: false, signal: null });
  });

  it('por npm exec, un Ctrl+C (que llega dos veces): el CAE con pdf.error', async () => {
    const result = await run([...INVOICE, '--pdf', '--json'], {
      hold: ['pdf', 1],
      npx: true,
      preloads: [noteExit()],
      signals: ['SIGINT'],
    });

    expect(JSON.parse(result.stdout)).toMatchObject({ cae: '75123456789012', pdf: CUT });
    expect(result.killed).toBe(false);
    expect(readFileSync(file('salida.txt'), 'utf8')).toBe('0');

    // En Linux el `sh` de npm queda como padre de arcli: también recibe la señal, termina por ella cuando arcli ya salió
    // y npm la repite. En macOS `sh` se reemplaza por arcli, y npm sale con su código.
    if (process.platform === 'darwin') {
      expect(result).toMatchObject({ code: 0, signal: null });
    }

    await waitFor(() => aliveBrowsers().length === 0, 'que se cierre el navegador');
  });

  it('con el plugin colgado: el CAE, exit 0 y sin navegadores', async () => {
    const result = await run([...INVOICE, '--pdf', '--json'], { hold: ['colgado', 1], signals: ['SIGINT'] });

    expect(JSON.parse(result.stdout)).toMatchObject({ cae: '75123456789012', pdf: CUT });
    expect(result).toMatchObject({ code: 0, killed: false, signal: null });
    await waitFor(() => aliveBrowsers().length === 0, 'que se cierre el navegador');
  });

  /** Con 200, más de lo que entra en un pipe: queda sin escribir hasta que alguien lea. */
  const resizeBatch = (count: number): void => {
    const [item] = JSON.parse(readFileSync(file('lote.json'), 'utf8')) as unknown[];

    writeFileSync(file('lote.json'), JSON.stringify(Array.from({ length: count }, () => item)));
  };

  it('con el plugin colgado, un lote grande y quien lee stdout después de dos segundos: completo y exit 0', async () => {
    resizeBatch(200);

    const result = await run([...batch(), '--pdf', '--json'], {
      hold: ['colgado', 1],
      lateReader: true,
      signalMs: 3000,
      signals: ['SIGINT'],
    });

    expect(result.stdout.length).toBeGreaterThan(65_536);
    expect(JSON.parse(result.stdout)).toHaveLength(200);
    expect(result).toMatchObject({ code: 0, killed: false, signal: null, stderr: '' });
    await waitFor(() => aliveBrowsers().length === 0, 'que se cierre el navegador');
  });

  it('un lote de 20 PDF: todos, sin avisos en stderr', async () => {
    resizeBatch(20);

    const result = await run([...batch(), '--pdf', '--json'], { answers: true, hold: ['pdf', 20], signals: [] });
    const items = JSON.parse(result.stdout) as Array<{ pdf: { ruta?: string } }>;

    expect(items.filter(({ pdf }) => pdf.ruta)).toHaveLength(20);
    expect(result).toMatchObject({ code: 0, stderr: '' });
  });

  it('con quien lee stdout lento y otra señal después: el documento completo', async () => {
    resizeBatch(200);

    const result = await run([...batch(), '--pdf', '--json'], {
      hold: ['pdf', 1],
      lateReader: true,
      signals: ['SIGINT', 'SIGINT'],
    });

    expect(result.stdout.length).toBeGreaterThan(65_536);
    expect(JSON.parse(result.stdout)).toHaveLength(200);
    expect(cutBySignal(result)).toBe(true);
    expect(result.killed).toBe(false);
    await waitFor(() => aliveBrowsers().length === 0, 'que se cierre el navegador');
  });

  it('con stdout cerrado: termina con 0 y sin navegadores', async () => {
    const result = await run([...INVOICE, '--pdf', '--json'], {
      closeStdout: true,
      hold: ['pdf', 1],
      signals: ['SIGINT'],
    });

    expect(result).toMatchObject({ code: 0, killed: false, signal: null });
    await waitFor(() => aliveBrowsers().length === 0, 'que se cierre el navegador');
  });

  it('sin señal: la ruta, y el navegador cerrado', async () => {
    const result = await run([...INVOICE, '--pdf', '--json'], { answers: true, hold: ['pdf', 1], signals: [] });

    expect(JSON.parse(result.stdout)).toMatchObject({ cae: '75123456789012', pdf: { ruta: expect.any(String) } });
    expect(result).toMatchObject({ code: 0, stderr: '' });
    await waitFor(() => aliveBrowsers().length === 0, 'que se cierre el navegador');
  });

  it('la E sin PDF: el CAE', async () => {
    const result = await run([...EXPORT_INVOICE, '--json'], {
      answers: true,
      hold: ['authorize', 1],
      signals: ['SIGINT'],
    });

    expect(JSON.parse(result.stdout)).toMatchObject({ cae: '75123456789012' });
    expect(result).toMatchObject({ code: 0, stderr: '' });
  });
});

describe.skipIf(process.platform === 'win32')('el cursor que escondió el spinner', () => {
  /** Lo último que se hizo con el cursor, de las dos salidas: el spinner usa una sola. */
  const cursor = ({ stderr, stdout }: Interrupted): string | undefined =>
    // eslint-disable-next-line no-control-regex
    (stdout + stderr).match(/\u001B\[\?25[hl]/g)?.at(-1);

  it('vuelve: antes de enviar', async () => {
    const result = await run(INVOICE, {
      hold: ['getNextVoucherNumber', 1],
      preloads: [fakeTerminal()],
      signals: ['SIGINT'],
    });

    expect(sent()).toEqual([]);
    expect(result.stdout + result.stderr).toContain('\u001B[?25l');
    expect(cursor(result)).toBe('\u001B[?25h');
  });

  it('vuelve: con una señal y la respuesta', async () => {
    const result = await run(INVOICE, {
      answers: true,
      hold: ['createVoucher', 1],
      preloads: [fakeTerminal()],
      signals: ['SIGINT'],
    });

    expect(result.stdout).toContain('75123456789012');
    expect(cursor(result)).toBe('\u001B[?25h');
  });

  it('vuelve: con dos señales', async () => {
    const result = await run(INVOICE, {
      hold: ['createVoucher', 1],
      preloads: [fakeTerminal()],
      signals: ['SIGINT', 'SIGINT'],
    });

    expect(plain(result.stderr)).toContain('arcli consultar fc 42 --pv 3 --testing');
    expect(cursor(result)).toBe('\u001B[?25h');
    expect(cutBySignal(result)).toBe(true);
  });
});
