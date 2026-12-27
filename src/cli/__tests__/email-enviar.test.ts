import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type * as Nodemailer from 'nodemailer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSelfSignedCertificate,
  OPENSSL_WARM_UP_TIMEOUT_MS,
  removeSelfSignedCertificates,
} from '../../lib/security/__tests__/self-signed-certificate';
import type { InvoicePdfData } from '../../modules/pdf/pdf.types';
import { startSmtpServer, type TestSmtpServer } from '../../services/email/__tests__/smtp-server.fixture';
import { mailDrafter } from '../../services/email/mail-draft';
import { smtpSender } from '../../services/email/smtp-sender';
import { at } from '../../testing/indices';
import { mockPdfRender } from '../../testing/pdf-renderer';
import { stripAnsi } from '../../ui';
import { reportCliError } from '../error-output';
import { listSelect } from '../interactive/list-select';
import { finishCut } from '../interruption';
import { createProgram } from '../program';

import { arcaAnswersWith, mirrorArca } from './arca-mirror.fixture';
import { CLIENT_CUIT, CLOCK_CONFIG, sdk, useClockFixture } from './clock.fixture';

/**
 * `arcli email enviar <tipo> <numero>` por el CLI entero: un ARCA falso que contesta lo que recibió al emitir, el
 * envío real por SMTP y un servidor de email en esta computadora. Lo que se compara es lo que sale, contra lo que
 * salió al emitir ese mismo comprobante con `--email`.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

/** Lo único que cambia del envío real: en qué certificado confía. */
const trusted = vi.hoisted(() => ({ ca: '' }));

vi.mock('nodemailer', async (original) => {
  const actual = await original<typeof Nodemailer>();

  return {
    createTransport: (options: { tls: object }) =>
      actual.createTransport({ ...options, tls: { ...options.tls, ca: trusted.ca } } as Parameters<
        typeof actual.createTransport
      >[0]),
  };
});

vi.mock('../interactive/list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../../services/email/mail-draft', () => ({ mailDrafter: { open: vi.fn() } }));

type Json = Record<string, unknown>;

const TO = 'cliente@ficticia.test';
const OTHER = 'otro@ficticia.test';
const SENDER = 'facturas@ficticia.test';
const PASSWORD = 'contraseña-ficticia';

const profile = useClockFixture();
let certificate: { cert: string; key: string };
let server: TestSmtpServer;
let drawingFails = false;

const flat = (text: string) => text.replace(/[│┃║╏╎┊▎╭╮╰╯─\s]+/g, ' ').trim();
const pdfFolder = () => join(profile.configDirectory, 'pdf');
const savedPdfs = () =>
  existsSync(pdfFolder())
    ? readdirSync(pdfFolder(), { encoding: 'utf8', recursive: true }).filter((path) => path.endsWith('.pdf'))
    : [];

function configure(email: Json | undefined = {}): void {
  const claveArchivo = join(profile.configDirectory, 'email.clave');

  writeFileSync(claveArchivo, `${PASSWORD}\n`, { mode: 0o600 });
  profile.writeConfig(
    profile.configWith(profile.healthy, {
      ...CLOCK_CONFIG,
      emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' },
      entornoPorDefecto: 'produccion',
      pdfCarpeta: pdfFolder(),
      email: { claveArchivo, puerto: server.port, servidor: '127.0.0.1', usuario: SENDER, ...email },
    }),
  );
}

/** Otro servidor, que contesta distinto. */
async function serverReplies(replies: Readonly<Record<string, string | null>>, email: Json = {}): Promise<void> {
  await server.close();
  server = await startSmtpServer({ certificate, replies });
  configure(email);
}

/** Corre el comando y termina como `index.ts`. */
async function run(...args: readonly string[]) {
  const [stdoutStart, stderrStart] = [profile.stdout.length, profile.stderr.length];
  let code = 0;

  try {
    await createProgram().parseAsync(['node', 'arcli', ...args]);
  } catch (error) {
    code = reportCliError(error, args.includes('--json'));
  }

  await finishCut();

  return {
    code,
    stderr: stripAnsi(profile.stderr.slice(stderrStart)),
    stdout: stripAnsi(profile.stdout.slice(stdoutStart)),
  };
}

const emissions = () => sdk.wsfe.createVoucher.mock.calls.length + sdk.wsfex.authorize.mock.calls.length;
const arcaCalls = () =>
  Object.values(sdk)
    .flatMap((service) => Object.values(service))
    .reduce((total, mock) => total + mock.mock.calls.length, 0);
/** Los emails enteros que recibió el servidor. */
const delivered = () => server.lines.filter((line) => line === '.').length;

/** `arcli email enviar`, que en ningún caso emite. */
async function sendIssued(...args: readonly string[]) {
  const before = emissions();
  const result = await run('email', 'enviar', ...args);

  expect(emissions(), 'no emite nada').toBe(before);

  return result;
}

async function failure(...args: readonly string[]): Promise<Json> {
  const { code, stderr, stdout } = await sendIssued(...args, '--json');

  expect(code).toBe(1);
  expect(stdout).toBe('');
  expect(stderr).not.toContain(PASSWORD);

  return JSON.parse(stderr) as Json;
}

async function emit(shortcut: string, ...args: readonly string[]): Promise<Json> {
  const { code, stderr, stdout } = await run(shortcut, ...args, '--emitir', '--json');

  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as Json;
}

const CONSUMER = ['--cs', '--cfinal'];
const CLIENT = ['--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'];
const FC = ['-m', '1000', ...CONSUMER];
const CBU = ['--cbu', '0110599520000012345678'];
const FE = [
  ...['--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St', '--pais-destino', '212'],
  ...['--cm', '1450,25', '--item', 'Consultoría|1|600'],
];
const noteOn = (shortcut: string) => ['--ac', shortcut, '--apv', '3', '--ar', '42'];

beforeAll(() => {
  const { certPath, keyPath } = createSelfSignedCertificate(30);

  certificate = { cert: readFileSync(certPath, 'utf8'), key: readFileSync(keyPath, 'utf8') };
  trusted.ca = certificate.cert;
}, OPENSSL_WARM_UP_TIMEOUT_MS);

afterAll(removeSelfSignedCertificates);

beforeEach(async () => {
  server = await startSmtpServer({ certificate });
  drawingFails = false;
  configure();
  mirrorArca();
  mockPdfRender(async () => {
    if (drawingFails) {
      throw new Error('no se pudo abrir la fuente');
    }

    return new Uint8Array([1, 2, 3]);
  });
  sdk.wsfex.getLastCmp.mockResolvedValue({
    FEXGetLast_CMPResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResult_LastCMP: { Cbte_nro: 41 } },
  });
});

const tty = [process.stdin.isTTY, process.stdout.isTTY] as const;

afterEach(async () => {
  [process.stdin.isTTY, process.stdout.isTTY] = tty;
  await server.close();
});

describe.each<{
  args: readonly string[];
  invoice?: readonly [string, ...string[]];
  shortcut: string;
}>([
  { args: ['-m', '12100', ...CLIENT], shortcut: 'fa' },
  { args: ['-m', '12100', ...CONSUMER], shortcut: 'fb' },
  { args: FC, shortcut: 'fc' },
  { args: ['-m', '5000000', ...CLIENT, ...CBU], shortcut: 'fcea' },
  { args: ['-m', '1000', ...CONSUMER, ...noteOn('fc')], invoice: ['fc', ...FC], shortcut: 'ncc' },
  { args: ['-m', '1000', ...CONSUMER], shortcut: 'rc' },
  { args: FE, shortcut: 'fe' },
  { args: [...noteOn('fe'), '--item', 'Ajuste|1|100'], invoice: ['fe', ...FE], shortcut: 'nce' },
])('email enviar $shortcut', ({ args, invoice, shortcut }) => {
  it.each(['--produccion', '--testing'])('%s: el mismo email que al emitir, con el PDF', async (environment) => {
    const send = vi.spyOn(smtpSender, 'send');

    configure({ asunto: '{tipo} {numero}', copia: true, cuerpo: 'Hola, {receptor}: {total}' });

    if (invoice) {
      await emit(...invoice, environment);
    }

    await emit(shortcut, ...args, environment, '--email', `${TO},${OTHER}`);

    const { code, stderr, stdout } = await sendIssued(
      ...[shortcut, '42', environment, '--email', `${TO},${OTHER}`, '--json'],
    );

    expect(code, stderr).toBe(0);

    const json = JSON.parse(stdout) as Json;
    const ruta = (json.pdf as Json).ruta as string;
    const [first, again] = send.mock.calls.map(([, message]) => message);

    expect(json).toMatchObject({
      atajo: shortcut,
      avisos: expect.any(Array),
      email: { enviado: true, para: [TO, OTHER] },
      entorno: environment.slice(2),
      numero: 42,
      puntoVenta: 3,
    });
    expect(again).toEqual({ ...first, attachment: { ...first?.attachment, name: basename(ruta) } });
    expect(again).toMatchObject({ bcc: SENDER, to: [TO, OTHER] });
    expect(again?.subject.startsWith('[PRUEBA] ')).toBe(environment === '--testing');
    expect(delivered()).toBe(2);
    expect(server.lines.filter((line) => line === `RCPT TO:<${OTHER}>`)).toHaveLength(2);
  });
});

it('un comprobante con ítems: el PDF del email los lleva, como al emitir', async () => {
  const drawn: InvoicePdfData[] = [];

  mockPdfRender(async (data) => {
    drawn.push(data);

    return new Uint8Array([1]);
  });
  await emit('fc', ...CONSUMER, '--item', 'Remera|2|15000', '--item', 'Envío|1|3500', '--email', TO);

  const { code, stderr } = await sendIssued('fc', '42', '--email', TO, '--json');

  expect(code, stderr).toBe(0);
  expect(drawn).toHaveLength(2);
  expect(drawn[0]?.items.map(({ descripcion }) => descripcion)).toEqual(['Remera', 'Envío']);
  expect(drawn[1]?.items).toEqual(drawn[0]?.items);
});

describe('la copia propia (`email.copia`), al emitir y con `email enviar`', () => {
  /** Por el servidor: a quiénes va y las líneas del mensaje que nombran la casilla propia. */
  const received = () => ({
    named: server.lines.filter((line) => line.includes(SENDER) && !/^(MAIL FROM|RCPT TO):/.test(line)),
    recipients: server.lines.filter((line) => line.startsWith('RCPT TO:')),
  });

  it('llega oculta: el mensaje solo nombra esa casilla como quien lo manda', async () => {
    configure({ copia: true });
    await emit('fc', ...FC, '--email', TO);
    await sendIssued('fc', '42', '--email', TO);

    const each = [`RCPT TO:<${TO}>`, `RCPT TO:<${SENDER}>`];

    expect(received()).toEqual({
      named: [`From: ${SENDER}`, `From: ${SENDER}`],
      recipients: [...each, ...each],
    });
    expect(server.lines.filter((line) => /^b?cc:/i.test(line))).toEqual([]);
  });

  it('si ya está entre los destinatarios, no se repite', async () => {
    const send = vi.spyOn(smtpSender, 'send');
    const own = SENDER.toUpperCase();

    configure({ copia: true });
    await emit('fc', ...FC, '--email', `${TO},${own}`);

    expect(at(send.mock.calls, 0)[1].bcc).toBeUndefined();
    expect(received().recipients).toHaveLength(2);
  });

  it('si el servidor no la acepta, al cliente le llega igual y lo dice', async () => {
    await serverReplies({ [`RCPT TO:<${SENDER}>`]: '550 no existe' }, { copia: true });

    expect((await emit('fc', ...FC, '--email', TO)).email).toMatchObject({
      enviado: true,
      error: { mensaje: `El servidor no aceptó ${SENDER}: ahí no salió. A las demás direcciones, sí.` },
    });
  });
});

it('en texto, dice dónde quedó el PDF y a quién salió; --asunto le gana al de la config', async () => {
  const send = vi.spyOn(smtpSender, 'send');

  configure({ asunto: 'El de siempre' });
  await emit('fc', ...FC, '--pv', '5');

  const { code, stderr, stdout } = await sendIssued(
    ...['fc', '42', '--pv', '5', '--email', TO, '--email', OTHER, '--asunto', 'Va {numero}'],
  );

  expect(code, stderr).toBe(0);
  expect(flat(stdout)).toContain('PDF guardado en');
  expect(flat(stdout)).toContain(`Enviado a ${TO}, ${OTHER}`);
  expect(at(send.mock.calls, 0)[1].subject).toBe('Va 00005-00000042');
});

describe('antes de buscar el comprobante y de hacer el PDF', () => {
  it.each<[string, readonly string[], string]>([
    ['sin --email', [], 'Falta a qué dirección mandar el email: `--email nombre@dominio.com`.'],
    ['una dirección mal escrita', ['--email', `ana,${TO}`], '"ana" no es un email válido'],
    ['un asunto vacío', ['--email', TO, '--asunto', ' '], 'El asunto del email no puede estar vacío'],
    ['una variable que no existe', ['--email', TO, '--asunto', '{monto}'], 'La variable "{monto}" no existe'],
  ])('%s', async (_name, args, message) => {
    const before = arcaCalls();
    const error = await failure('fc', '42', ...args);

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', error: expect.stringContaining(message) });
    expect(arcaCalls()).toBe(before);
    expect(savedPdfs()).toEqual([]);
  });

  it('sin el email configurado', async () => {
    configure({ claveArchivo: undefined });

    const before = arcaCalls();

    expect(await failure('fc', '42', '--email', TO)).toMatchObject({
      codigo: 'EMAIL_NOT_CONFIGURED',
      detalles: { faltan: ['email.claveArchivo'] },
    });
    expect(arcaCalls()).toBe(before);
    expect(savedPdfs()).toEqual([]);
  });
});

describe('si no sale, es el error del comando', () => {
  it.each<[string, Readonly<Record<string, string | null>>, string, RegExp]>([
    ['la contraseña', { AUTH: '535 no' }, 'EMAIL_AUTH_ERROR', /no aceptó el usuario/],
    ['rechazado', { FIN: '550 no' }, 'EMAIL_SEND_ERROR', /pero no el email/],
    ['no se sabe', { FIN: 'corta' }, 'EMAIL_UNCERTAIN', /no confirmó si lo mandó/],
  ])('%s: con su código, y dice dónde quedó el PDF', async (_name, replies, codigo, message) => {
    await emit('fc', ...FC);
    await serverReplies(replies);

    const error = await failure('fc', '42', '--email', TO);
    const sugerencia = String(error.sugerencia);

    expect(error).toMatchObject({ codigo, error: expect.stringMatching(message) });
    expect(savedPdfs()).toHaveLength(1);
    expect(sugerencia).toContain(`El PDF quedó guardado en ${join(pdfFolder(), at(savedPdfs(), 0))}.`);
    expect(sugerencia).not.toMatch(/no lo emitas/);
    expect(sugerencia.includes('Puede que haya salido igual')).toBe(codigo === 'EMAIL_UNCERTAIN');
  });

  it('el servidor no acepta a ninguno, aunque acepte la copia propia', async () => {
    await emit('fc', ...FC);
    await serverReplies({ [`RCPT TO:<${TO}>`]: '550 no existe' }, { copia: true });

    expect(await failure('fc', '42', '--email', TO)).toMatchObject({
      codigo: 'EMAIL_SEND_ERROR',
      error: `El servidor no aceptó ${TO}: el email no le llegó a nadie más que a tu copia.`,
    });
  });

  it('uno rechazado y otro aceptado: salió, y dice a cuál no', async () => {
    await emit('fc', ...FC);
    await serverReplies({ [`RCPT TO:<${TO}>`]: '550 no existe' });

    const args = ['fc', '42', '--email', `${TO},${OTHER}`];
    const json = await sendIssued(...args, '--json');
    const text = await sendIssued(...args);
    const message = `El servidor no aceptó ${TO}: ahí no salió. A las demás direcciones, sí.`;

    expect([json.code, text.code]).toEqual([0, 0]);
    expect((JSON.parse(json.stdout) as Json).email).toMatchObject({
      enviado: true,
      error: { codigo: 'EMAIL_SEND_ERROR', mensaje: message },
      para: [TO, OTHER],
    });
    expect(flat(text.stdout)).toContain(message);
  });

  it.each<[string, Readonly<Record<string, null>>, string, string, RegExp]>([
    ['antes de entregarlo', { DATA: null }, 'DATA', 'EMAIL_SEND_ERROR', /Se cortó antes de mandar el email: no salió/],
    ['ya entregado', { FIN: null }, '.', 'EMAIL_UNCERTAIN', /no confirmó si lo mandó/],
  ])('Ctrl+C %s', async (_name, replies, reached, codigo, message) => {
    await emit('fc', ...FC);
    await serverReplies(replies);

    const sending = failure('fc', '42', '--email', TO);

    await vi.waitFor(() => expect(server.lines).toContain(reached), { timeout: 5000 });
    process.emit('SIGINT', 'SIGINT');

    expect(await sending).toMatchObject({
      codigo,
      error: expect.stringMatching(message),
      sugerencia: expect.stringContaining('El PDF quedó guardado en'),
    });
  });
});

describe('sin PDF no se manda nada: el error de `pdf generar`', () => {
  it.each<[string, readonly string[], () => Promise<void>, string]>([
    ['no existe', ['fc', '42'], async () => undefined, 'VOUCHER_NOT_FOUND'],
    ['un tipo que no existe', ['zz', '42'], async () => undefined, 'INPUT_VALIDATION_ERROR'],
    [
      'es de otro sistema, con CAEA',
      ['fc', '42', '--arca'],
      async () => {
        await emit('fc', ...FC);
        arcaAnswersWith({ EmisionTipo: 'CAEA' });
      },
      'PDF_GENERATION_ERROR',
    ],
    [
      'no se puede dibujar',
      ['fc', '42'],
      async () => {
        await emit('fc', ...FC);
        drawingFails = true;
      },
      'PDF_GENERATION_ERROR',
    ],
  ])('%s', async (_name, args, prepare, codigo) => {
    await prepare();

    const error = await failure(...args, '--email', TO);
    const { stderr } = await run('pdf', 'generar', ...args, '--json');

    expect(error).toMatchObject({ codigo });
    expect(error).toEqual(JSON.parse(stderr));
    expect(delivered()).toBe(0);
  });
});

it('lo que se pasa para el PDF va al PDF y al email', async () => {
  const send = vi.spyOn(smtpSender, 'send');

  await emit('fa', '-m', '12100', ...CLIENT);
  await sendIssued('fa', '42', '--email', TO, '--receptor-nombre', 'Cliente de Prueba SA');

  expect(at(send.mock.calls, 0)[1].text).toContain('Receptor: Cliente de Prueba SA');
});

it.each([
  ['fc', FC],
  ['fe', FE],
])('%s: si el email falla al emitir, el comando que sugiere lo manda', async (shortcut, args) => {
  await serverReplies({ FIN: '550 no' });

  const { email } = await emit(shortcut, ...args, '--email', `${TO},${OTHER}`, '--asunto', 'Va {numero}');
  const { sugerencia } = (email as { error: { sugerencia: string } }).error;
  const [, command = ''] = /`arcli (email enviar [^`]+)`/.exec(sugerencia) ?? [];

  expect(command).toBe(
    `email enviar ${shortcut} 42 --pv 3 --produccion --email "${TO},${OTHER}" --asunto 'Va {numero}'`,
  );

  await serverReplies({});
  const words = [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, a, b, c]) => a ?? b ?? c ?? '');

  expect((await run(...words)).code).toBe(0);
  expect(delivered()).toBe(1);
});

it('si falla al emitir, en texto el comando sale entero en una línea', async () => {
  await serverReplies({ FIN: '550 no' });

  const recipients = [TO, OTHER, 'administracion@ficticia.test', 'compras@ficticia.test'].join(',');
  const { stdout } = await run('fc', ...FC, '--emitir', '--email', recipients);
  const lines = stdout.split('\n').filter((line) => line.includes('arcli email enviar'));

  expect(lines).toEqual([
    expect.stringMatching(new RegExp(`arcli email enviar fc 42 --pv 3 --produccion --email "${recipients}"$`)),
  ]);
});

describe('con avisos del PDF', () => {
  const NOTICE = '--receptor-nombre';
  const args = ['fa', '42', '--email', TO];
  const inTerminal = (answer: boolean) => {
    process.stdin.isTTY = true;
    process.stdout.isTTY = true;
    vi.mocked(listSelect).mockReset().mockResolvedValue(answer);
  };

  beforeEach(async () => {
    await emit('fa', '-m', '12100', ...CLIENT);
  });

  it('en una terminal los muestra y pregunta, con "No" marcado: con "No" no manda nada', async () => {
    inTerminal(false);

    const { code, stdout } = await sendIssued(...args);

    expect(code).toBe(0);
    expect(at(vi.mocked(listSelect).mock.calls, 0)[0]).toMatchObject({ default: false });
    expect(flat(stdout)).toMatch(/PDF guardado en .*--receptor-nombre.*No se mandó el email\. El PDF quedó guardado\./);
    expect(savedPdfs()).toHaveLength(1);
    expect(delivered()).toBe(0);
  });

  it('con "Sí" lo manda, sin repetir los avisos', async () => {
    inTerminal(true);

    const { stdout } = await sendIssued(...args);

    expect(delivered()).toBe(1);
    expect(flat(stdout)).toContain(`Enviado a ${TO}`);
    expect(stdout.split(NOTICE)).toHaveLength(2);
    expect(stdout.split('PDF guardado en')).toHaveLength(2);
  });

  it('sin avisos no pregunta', async () => {
    inTerminal(false);
    await sendIssued(
      ...[...args, '--receptor-nombre', 'X SA', '--receptor-domicilio', 'Calle 1', '--descripcion', 'Uno'],
      ...['--cv', 'contado'],
    );

    expect(listSelect).not.toHaveBeenCalled();
    expect(delivered()).toBe(1);
  });

  it('con --json en una terminal, o sin terminal, lo manda sin preguntar', async () => {
    const text = await sendIssued(...args);

    inTerminal(false);

    const json = await sendIssued(...args, '--json');

    expect(flat(text.stdout)).toContain(NOTICE);
    expect((JSON.parse(json.stdout) as { avisos: string[] }).avisos.join()).toContain(NOTICE);
    expect(listSelect).not.toHaveBeenCalled();
    expect(delivered()).toBe(2);
  });

  it('si el email falla, se informan igual', async () => {
    await serverReplies({ FIN: '550 no' });

    expect((await failure(...args)).sugerencia).toContain(NOTICE);
    expect(flat((await sendIssued(...args)).stderr)).toContain(NOTICE);
  });
});

describe('el borrador', () => {
  const open = vi.mocked(mailDrafter.open);
  const ASUNTO = 'Va "la" $(x) `y`; ñ & {numero}';
  const terminal = (isTTY = true) => {
    process.stdin.isTTY = isTTY;
    process.stdout.isTTY = isTTY;
  };
  const drafted = () => at(open.mock.calls, 0)[0];

  beforeEach(async () => {
    open.mockReset().mockResolvedValue({ attached: true });
    await emit('fc', ...FC);
    terminal();
  });

  it('con --borrador abre el borrador con el PDF y no manda nada, aunque el email esté configurado', async () => {
    const { code, stdout } = await sendIssued(
      'fc',
      '42',
      '--email',
      `${TO},${OTHER}`,
      '--asunto',
      ASUNTO,
      '--borrador',
    );

    expect(code).toBe(0);
    expect(delivered()).toBe(0);
    expect(open).toHaveBeenCalledTimes(1);
    expect(drafted()).toMatchObject({
      attachmentPaths: [join(pdfFolder(), at(savedPdfs(), 0))],
      subject: 'Va "la" $(x) `y`; ñ & 00003-00000042',
      to: [TO, OTHER],
    });
    expect(drafted().text).toContain('CAE:');
    expect(flat(stdout)).toContain('ARCLI abrió el borrador en Mail');
    expect(flat(stdout)).toContain('Falta enviarlo');
    expect(stdout).not.toMatch(/enviado|arcli email configurar/i);
  });

  it.each<[string, Json | undefined, RegExp]>([
    ['sin configurar', { claveArchivo: undefined, servidor: undefined, usuario: undefined }, /Para que ARCLI/],
    ['a medio configurar', { claveArchivo: undefined }, /falta configurar.*email\.claveArchivo/],
  ])('%s, en una terminal es lo que hace sin pedirlo, y dice cómo configurar', async (_name, email, message) => {
    configure(email);

    const { code, stdout } = await sendIssued('fc', '42', '--email', TO);

    expect(code).toBe(0);
    expect(open).toHaveBeenCalledTimes(1);
    expect(flat(stdout)).toMatch(message);
    expect(stdout).not.toMatch(/enviado/i);
  });

  it('sin poder adjuntar, dice que falta adjuntarlo y dónde está el PDF', async () => {
    open.mockResolvedValue({ attached: false, textLeftOut: true });

    const { stdout } = await sendIssued('fc', '42', '--email', TO, '--borrador');
    const text = flat(stdout);

    expect(text).toContain('Falta adjuntar el PDF a mano y enviarlo');
    expect(text).toContain('El texto era muy largo');
    expect(stdout.replace(/[│┃║╭╮╰╯─\s]+/g, '')).toContain(at(drafted().attachmentPaths, 0).replace(/\s/g, ''));
    expect(stdout).not.toMatch(/enviado/i);
  });

  it('si no se puede abrir, es el error del comando: dice por qué y dónde está el PDF', async () => {
    open.mockRejectedValue(new Error('el sistema no encontró un programa de correo.'));

    const { code, stderr } = await sendIssued('fc', '42', '--email', TO, '--borrador');

    expect(code).toBe(1);
    expect(flat(stderr)).toContain('No se pudo abrir el borrador: el sistema no encontró un programa de correo.');
    expect(stderr.replace(/[│┃║╭╮╰╯─\s]+/g, '')).toContain(at(drafted().attachmentPaths, 0).replace(/\s/g, ''));
    expect(savedPdfs()).toHaveLength(1);
  });

  it.each<[string, boolean, readonly string[]]>([
    ['con --json', true, ['--json']],
    ['sin terminal', false, []],
  ])('--borrador %s es un error de entrada, antes de buscar el comprobante', async (_name, isTTY, args) => {
    terminal(isTTY);

    const before = arcaCalls();
    const { code, stderr } = await sendIssued('fc', '42', '--email', TO, '--borrador', ...args);

    expect(code).not.toBe(0);
    expect(flat(stderr)).toContain('necesita una terminal');
    expect(arcaCalls()).toBe(before);
    expect(open).not.toHaveBeenCalled();
  });

  it('sin configurar y con --json, sigue EMAIL_NOT_CONFIGURED', async () => {
    configure({ claveArchivo: undefined });

    expect(await failure('fc', '42', '--email', TO)).toMatchObject({ codigo: 'EMAIL_NOT_CONFIGURED' });
    expect(open).not.toHaveBeenCalled();
  });
});
