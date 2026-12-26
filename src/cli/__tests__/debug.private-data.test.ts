import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type * as Nodemailer from 'nodemailer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { debugError } from '../../lib/debug/debug-error';
import { DEBUG_PREFIX, setDebugOutput } from '../../lib/debug/debug-log';
import { smtpSender } from '../../services/email/smtp-sender';
import { useArcaDeadlines } from '../../testing/arca-deadlines';
import { soapAnswer, soapFault } from '../../testing/arca-server';
import { startDebug } from '../debug';
import { reportCliError } from '../error-output';
import { finishCut } from '../interruption';
import { createProgram } from '../program';

import { useArcaProfileFixture } from './arca-profile.fixture';

/**
 * Lo que `--debug` escribe nunca trae un dato privado: el CLI entero, con el SDK de verdad contra un ARCA local, y datos
 * centinela en todo lo que lee, manda y recibe, también cuando falla.
 */
vi.setConfig({ testTimeout: 30_000 });

const sendMail = vi.hoisted(() => vi.fn());

vi.mock('nodemailer', async (importOriginal) => ({
  ...(await importOriginal<typeof Nodemailer>()),
  createTransport: () => ({ close: () => undefined, sendMail, use: () => undefined }),
}));

const profile = useArcaProfileFixture();
const arca = useArcaDeadlines();

const PRIVATE = {
  cbu: '0110599520000012345678',
  clientCuit: '30709965812',
  clientName: 'Zutanocentinela',
  dni: '30123456',
  email: 'zutano@centinela.test',
  issuerCuit: '20123456786',
  password: 'clavecentinela',
  sign: 'signcentinela',
  street: 'Callecentinela',
  token: 'tokencentinela',
  user: 'usuario@centinela.test',
} as const;

const EVERYTHING = Object.values(PRIVATE).join(' ');
/** Una causa que trae todo adentro, como un error de una librería con el pedido entero. */
const LEAKY = `${EVERYTHING}\n    at ${PRIVATE.clientName} (/Users/${PRIVATE.clientName}/x.js:1:2)`;

const loginAnswer = (): string => {
  const expires = new Date(Date.now() + 3_600_000).toISOString();
  const ticket = `<loginTicketResponse version="1.0"><header><source>${EVERYTHING}</source><destination>x</destination><uniqueId>1</uniqueId><generationTime>2026-01-01T00:00:00.000-03:00</generationTime><expirationTime>${expires}</expirationTime></header><credentials><token>${PRIVATE.token}</token><sign>${PRIVATE.sign}</sign></credentials></loginTicketResponse>`;

  return soapAnswer('loginCms', `<loginCmsReturn>${ticket.replaceAll('<', '&lt;')}</loginCmsReturn>`);
};

/** WSAA siempre da el ticket centinela; `answers`, el cuerpo entero de otras operaciones. */
type Answers = Readonly<Record<string, { readonly cuerpo?: string; readonly estado: number }>>;

function arcaAnswers(answers: Answers = {}) {
  arca.server.respond((operation) =>
    operation === 'loginCms' && !answers.loginCms ? { cuerpo: loginAnswer(), estado: 200 } : answers[operation],
  );
}

beforeEach(() => {
  profile.writeConfig({
    cert: { testing: arca.certPath },
    consultarPadron: false,
    cuenta: { cbu: PRIVATE.cbu },
    cuit: PRIVATE.issuerCuit,
    exportacion: { actividad: 620100 },
    key: { testing: arca.keyPath },
    pdf: 'nunca',
    puntoVentaPorDefecto: 3,
  });
  sendMail.mockReset();
  arcaAnswers();
});

afterEach(() => setDebugOutput(undefined));

async function execute(args: readonly string[], debug = false) {
  const before = profile.stderr.length;
  const stdoutBefore = profile.stdout.length;

  process.exitCode = 0;
  startDebug({ argv: debug ? args : [], assistant: false, env: {} });

  try {
    await createProgram().parseAsync(['node', 'arcli', ...args]);
  } catch (error) {
    debugError(error);
    process.exitCode = reportCliError(error, args.includes('--json'));
  } finally {
    await finishCut();
  }

  const lines = profile.stderr.slice(before).split('\n');

  return {
    debug: lines.filter((line) => line.startsWith(DEBUG_PREFIX)),
    exitCode: process.exitCode,
    rest: lines.filter((line) => !line.startsWith(DEBUG_PREFIX)).join('\n'),
    stdout: profile.stdout.slice(stdoutBefore),
  };
}

/** Con `--debug`, por stderr como `index.ts`. */
async function debugged(...args: readonly string[]) {
  const run = await execute([...args, '--debug'], true);

  setDebugOutput(undefined);

  return run;
}

const pemLines = (path: string) =>
  readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 20);

function expectNothingPrivate(lines: readonly string[]): void {
  const text = lines.join('\n').toLowerCase();
  const secrets = [
    ...Object.values(PRIVATE),
    ...pemLines(arca.keyPath),
    ...pemLines(arca.certPath),
    homedir(),
    profile.configDirectory,
    'BEGIN',
    '</',
  ];

  expect(lines.length).toBeGreaterThan(1);
  for (const secret of secrets) {
    expect(text).not.toContain(secret.toLowerCase());
  }
}

const TO_CLIENT = ['--cs', '--ir-ri', '--cuit', PRIVATE.clientCuit, '--receptor-nombre', PRIVATE.clientName];
const FC = ['fc', '-m', '12100', ...TO_CLIENT, '--receptor-domicilio', PRIVATE.street, '--testing'];
const FAILED = { cuerpo: soapFault('coe.notAuthorized', LEAKY), estado: 500 };

const rejected = (code: number) =>
  soapAnswer(
    'FECAESolicitar',
    `<FECAESolicitarResult><FeCabResp><Resultado>R</Resultado></FeCabResp><FeDetResp><FECAEDetResponse><Resultado>R</Resultado><Observaciones><Obs><Code>${code}</Code><Msg>${EVERYTHING}</Msg></Obs></Observaciones></FECAEDetResponse></FeDetResp></FECAESolicitarResult>`,
  );

describe('nada privado en lo que escribe --debug', () => {
  it('al emitir', async () => {
    const { debug, exitCode } = await debugged(...FC, '--emitir', '--json');

    expect(exitCode).toBe(0);
    expect(debug.join('\n')).toMatch(/pedido servicio=wsfe operacion=FECAESolicitar .*resultado=ok respuesta=A/);
    expect(debug.join('\n')).toContain('ticket servicio=wsfe origen=nuevo');
    expectNothingPrivate(debug);
  });

  it('al emitir una factura E', async () => {
    const { debug, exitCode } = await debugged(
      ...['fe', '--receptor-nombre', PRIVATE.clientName, '--receptor-domicilio', PRIVATE.street],
      ...['--pais-destino', '212', '--cuit-pais', '55000002126', '--item', `${PRIVATE.clientName}|1|1500`],
      ...['--moneda', 'PES', '--testing', '--emitir'],
    );

    expect(exitCode).toBe(0);
    expect(debug.join('\n')).toMatch(/servicio=wsfex operacion=FEXAuthorize ms=\d+ resultado=ok respuesta=A$/m);
    expectNothingPrivate(debug);
  });

  it.each([
    ['WSAA rechaza el login', 'loginCms', FAILED, 'rechazo=coe.notAuthorized'],
    ['ARCA contesta una página', 'FECAESolicitar', { estado: 502 }, 'http=502'],
    ['un Fault con datos', 'FECAESolicitar', FAILED, 'http=500'],
    ['ARCA rechaza el comprobante', 'FECAESolicitar', { cuerpo: rejected(10015), estado: 200 }, 'codigos=10015'],
    // Un código que en realidad es un documento no pasa por código.
    [
      'un código que no lo es',
      'FECAESolicitar',
      { cuerpo: rejected(Number(PRIVATE.dni)), estado: 200 },
      'resultado=ok',
    ],
  ] as const)('al emitir, si %s', async (_name, operation, answer, shown) => {
    arcaAnswers({ [operation]: answer });

    const { debug, exitCode } = await debugged(...FC, '--emitir');

    expect(exitCode).not.toBe(0);
    expect(debug.join('\n')).toContain(shown);
    expectNothingPrivate(debug);
  });

  it.each([
    [['ultimos', 'fc', '--testing'], 'FECompUltimoAutorizado'],
    [['padron', PRIVATE.clientCuit, '--testing'], 'getPersona_v2'],
    [['consultar', 'fc', '7', '--testing'], 'FECompConsultar'],
  ] as const)('al consultar con %j, bien o mal', async (args, operation) => {
    const fine = await debugged(...args);

    arcaAnswers({ [operation]: FAILED });

    const failed = await debugged(...args);

    expect(failed.debug.join('\n')).toMatch(new RegExp(`operacion=${operation} .*resultado=error`));
    expect(failed.debug.join('\n')).toContain('ticket servicio=');
    expectNothingPrivate(fine.debug);
    expectNothingPrivate(failed.debug);
  });

  it('con clientes guardados y con un comando mal escrito', async () => {
    const saved = await debugged(
      ...['clientes', 'agregar', '--cuit', PRIVATE.clientCuit, '--nombre', PRIVATE.clientName],
      ...['--email', PRIVATE.email, '--domicilio', PRIVATE.street],
    );
    const searched = await debugged('clientes', PRIVATE.clientName);
    const wrong = await debugged('fc', `--${PRIVATE.clientName}`, PRIVATE.email);
    const unknown = await debugged(PRIVATE.clientName);

    expect(searched.debug.join('\n')).toContain('datos base=clientes accion=abierta');
    expect(wrong.debug.join('\n')).toContain('error clase=CommanderError codigoExterno=commander.unknownOption');
    [saved, searched, wrong, unknown].forEach(({ debug }) => expectNothingPrivate(debug));
  });

  it('al mandar un email que sale y uno que falla con todo en el error', async () => {
    const account = {
      password: PRIVATE.password,
      port: 587,
      sender: PRIVATE.user,
      server: 'smtp.centinela.test',
      user: PRIVATE.user,
    };
    const message = { subject: PRIVATE.clientName, text: EVERYTHING, to: [PRIVATE.email] };
    const lines: string[] = [];

    setDebugOutput((line) => lines.push(line));
    sendMail.mockResolvedValueOnce({ rejected: [] });
    await smtpSender.send(account, message);
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error(LEAKY), { code: 'EAUTH', command: EVERYTHING, response: EVERYTHING, responseCode: 535 }),
    );
    await smtpSender.send(account, message).catch(debugError);

    expect(lines.join('\n')).toContain('email puerto=587');
    expect(lines.join('\n')).toContain('resultado=error motivo=contrasena codigoExterno=EAUTH smtp=535');
    expect(lines.join('\n')).not.toContain('smtp.centinela');
    expectNothingPrivate(lines);
  });

  it('con los certificados, también con una clave pegada donde va la ruta', async () => {
    const pasted = readFileSync(arca.keyPath, 'utf8');
    const folder = join(profile.configDirectory, PRIVATE.clientName);
    const broken = join(folder, 'roto.crt');

    mkdirSync(folder);
    writeFileSync(broken, `-----BEGIN CERTIFICATE-----\n${EVERYTHING}\n-----END CERTIFICATE-----\n`);

    const runs = [
      await debugged('certificado', 'generar', '--testing', '--json'),
      await debugged('certificado', 'importar', broken, '--testing'),
      await debugged('certificado', 'importar', pasted, '--testing'),
      await debugged('config', 'establecer', 'key.testing', pasted),
    ];

    runs.forEach(({ debug }) => expectNothingPrivate(debug));
  });
});

describe('--debug no cambia nada más', () => {
  it.each([
    ['una emisión devuelve su CAE', [...FC, '--emitir', '--json'], {}, 0, /"cae": "\d+"/],
    ['un error se muestra igual', ['ultimos', 'fc', '--testing'], { FECompUltimoAutorizado: FAILED }, 1, /ERROR/],
  ] as const)('si no se puede escribir, %s', async (_name, args, answers, exitCode, shown) => {
    arcaAnswers(answers);

    const plain = await execute(args);
    const failing = vi.fn(() => {
      throw new Error('disco lleno');
    });

    setDebugOutput(failing);

    const run = await execute(args);

    expect(failing).toHaveBeenCalled();
    expect(run.exitCode).toBe(exitCode);
    expect(run.rest).toBe(plain.rest);
    expect(run.stdout + run.rest).toMatch(shown);
  });

  it.each([[['--json']], [[]]] as const)('la salida, los errores y el código son los mismos con %j', async (extra) => {
    const args = ['ultimos', 'fc', '--testing', ...extra];

    for (const answers of [{}, { FECompUltimoAutorizado: FAILED }]) {
      arcaAnswers(answers as Answers);

      const plain = await execute(args);
      const withDebug = await debugged(...args);

      expect(plain.debug).toEqual([]);
      expect(withDebug.debug.length).toBeGreaterThan(2);
      expect({ ...withDebug, debug: [] }).toEqual(plain);
    }
  });
});
