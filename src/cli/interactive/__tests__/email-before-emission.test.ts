import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type * as Nodemailer from 'nodemailer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSelfSignedCertificate,
  OPENSSL_WARM_UP_TIMEOUT_MS,
  removeSelfSignedCertificates,
} from '../../../lib/security/__tests__/self-signed-certificate';
import { BACK } from '../../../modules/interactive/wizard';
import { startSmtpServer, type TestSmtpServer } from '../../../services/email/__tests__/smtp-server.fixture';
import { mockPdfRender } from '../../../testing/pdf-renderer';
import { stripAnsi } from '../../../ui';
import { CLOCK_ASSISTANT_CONFIG } from '../../__tests__/clock.fixture';
import { onBatchResult } from '../../commands/__tests__/batch-review.fake';
import { EmissionCancelledError } from '../../emission-cancelled';
import { runFileLoadFlow } from '../file-load.flow';
import { createInteractiveSession } from '../session';

import {
  DO_NOT_EMIT,
  EMIT,
  expectFinished,
  FC_ARGS,
  FE_ARGS,
  noteEArgs,
  type OnePathRun,
  RI_ARGS,
  runAssistant,
  runCommand,
  useOnePathFixture,
} from './one-path.fixture';
import { ctrlC, type Steps } from './one-path.prompts';

/**
 * Con `--email` o `"email"` y el email sin configurar, se ofrece configurarlo antes de "¿Emitimos?". Con un ARCA falso,
 * la guía de verdad y un servidor de email en esta computadora.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../batch-review', async () => {
  const { closeBatchResult, keepWholeBatch } = await import('../../commands/__tests__/batch-review.fake');

  return { reviewBatch: keepWholeBatch, reviewBatchResult: closeBatchResult };
});
vi.mock('../prompts', async (original) => {
  const base = (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>());

  // La contraseña del guion se responde como cualquier texto.
  return { ...base, askSecretStep: base.askTextStep };
});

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

const SENDER = 'facturas@ficticia.test';
const TO = 'cliente@ficticia.test';
const OFFER = /todavía no está configurado/;
const QUESTION = /Emitimos/;
const YES = [OFFER, 'Sí, configurarlo'] as const;
const NO = [OFFER, 'Ahora no'] as const;
const WILL_NOT_BE_SENT = /El email no va a salir\. Podés emitir igual/;
const NEEDS_PDF = /El email no va a salir: lleva el PDF y faltan datos del emisor\. Podés emitir igual/g;
const GAP = /Para mandar emails falta configurar/;

const profile = useOnePathFixture();
let certificate: { cert: string; key: string };
let server: TestSmtpServer;

/** La guía entera, hasta el servidor local, sin mandar la prueba. */
const setup = (): Steps => [
  YES,
  [/Desde qué email/, 'Otro'],
  [/Tu email/, SENDER],
  [/Servidor/, '127.0.0.1'],
  [/Puerto/, String(server.port)],
  [/Usuario/, SENDER],
  [/^Contraseña:/, 'una contraseña ficticia'],
  [/email de prueba/, 'Ahora no'],
];

function configure(extra: Record<string, unknown> = {}): void {
  profile.writeConfig(
    profile.configWith(profile.healthy, {
      ...CLOCK_ASSISTANT_CONFIG,
      emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' },
      pdfCarpeta: join(profile.configDirectory, 'pdf'),
      ...extra,
    }),
  );
}

const savedEmail = () =>
  (JSON.parse(readFileSync(join(profile.configDirectory, 'config.json'), 'utf8')) as { email?: object }).email;
const delivered = () => server.lines.filter((line) => line === '.').length;
const shown = (run: OnePathRun) => stripAnsi([...run.before, ...run.after].join('')).replace(/[│┃║╭╮╰╯─\s]+/g, ' ');
const offers = (run: OnePathRun) => run.asked.filter((message) => OFFER.test(message)).length;

beforeAll(() => {
  const { certPath, keyPath } = createSelfSignedCertificate(30);

  certificate = { cert: readFileSync(certPath, 'utf8'), key: readFileSync(keyPath, 'utf8') };
  trusted.ca = certificate.cert;
}, OPENSSL_WARM_UP_TIMEOUT_MS);

afterAll(removeSelfSignedCertificates);

/** Cuáles marcó con avisos la vista del resultado del último lote. */
let warned: Array<boolean | undefined> = [];

beforeEach(async () => {
  warned = [];
  onBatchResult(({ items }) => {
    warned = items.map(({ warning }) => warning);
  });
  server = await startSmtpServer({ certificate });
  mockPdfRender(async () => new Uint8Array([1]));
  configure();
});

afterEach(async () => {
  onBatchResult(undefined);
  await server.close();
});

const ASSOCIATED = ['--ac', 'fc', '--apv', '3', '--ar', '41', '--afecha', '01/11/2026'];

describe.each<[string, readonly string[]]>([
  ['Factura C', FC_ARGS],
  ['Factura A', ['fa', '-m', '1000', '--cs', ...RI_ARGS]],
  ['Nota de crédito C', ['ncc', '-m', '100', '--cs', '--cfinal', ...ASSOCIATED]],
  ['FCE A', ['fcea', '-m', '5000000', '--cs', ...RI_ARGS, '--cbu', '0110599520000012345678']],
  ['Recibo C', ['rc', '-m', '1000', '--cs', '--cfinal']],
  ['Factura E', FE_ARGS],
  ['Nota de crédito E', noteEArgs('nce')],
])('comando en una terminal: %s', (_name, args) => {
  it('ofrece configurarlo antes de "¿Emitimos?" y manda con la cuenta recién guardada', async () => {
    const steps: Steps = [...setup(), EMIT];
    const run = await runCommand([...args, '--email', TO], { steps });

    expectFinished(run, steps);
    expect(run.requests).toHaveLength(1);
    expect(delivered()).toBe(1);
    expect(savedEmail()).toMatchObject({ servidor: '127.0.0.1', usuario: SENDER });
  });
});

describe('comando en una terminal', () => {
  const args = [...FC_ARGS, '--email', TO];

  it.each<[string, Steps]>([
    ['"Ahora no"', [NO]],
    ['Esc en la oferta', [[OFFER, BACK]]],
    ['la guía sin terminar', [YES, [/Desde qué email/, BACK]]],
  ])('%s: vuelve a "¿Emitimos?", emite y queda dicho que el email no sale', async (_name, answers) => {
    const steps: Steps = [...answers, EMIT];
    const run = await runCommand(args, { steps });

    expectFinished(run, steps);
    expect(offers(run)).toBe(1);
    expect(run.requests).toHaveLength(1);
    expect(delivered()).toBe(0);
    expect(shown(run)).toMatch(WILL_NOT_BE_SENT);
  });

  it.each<[string, RegExp, Steps]>([
    ['la oferta', OFFER, []],
    ['la guía', /Desde qué email/, [YES]],
  ])('Ctrl+C en %s: cancela sin emitir', async (_name, cut, steps) => {
    const run = await runCommand(args, {
      onAsk: (message) => {
        if (cut.test(message)) {
          throw ctrlC();
        }
      },
      steps,
    });

    expect(run.error).toBeInstanceOf(EmissionCancelledError);
    expect(run.requests).toHaveLength(0);
    expect(delivered()).toBe(0);
  });

  it('haber configurado en el medio no cambia lo que se le manda a ARCA', async () => {
    const plain = await runCommand(FC_ARGS, { steps: [EMIT] });
    const withSetup = await runCommand(args, { steps: [...setup(), EMIT] });

    expect(withSetup.requests).toEqual(plain.requests);
  });

  it('sin email pedido no aparece nada nuevo', async () => {
    const run = await runCommand(FC_ARGS, { steps: [EMIT] });

    expectFinished(run, [EMIT]);
    expect(shown(run)).not.toMatch(/email/i);
  });

  it.each<[string, readonly string[], Record<string, unknown>, boolean]>([
    ['--emitir', ['--emitir'], {}, true],
    ['`emitir si` en la config', [], { output: { emitirPorDefecto: true } }, true],
    ['--json', ['--json'], {}, true],
    ['sin terminal', [], {}, false],
  ])('con %s no pregunta: avisa como siempre', async (_name, flags, config, terminal) => {
    configure(config);
    process.stdin.isTTY = terminal;
    process.stdout.isTTY = terminal;

    const run = await runCommand([...args, ...flags], { steps: [] });

    expectFinished(run, []);
    expect(shown(run)).toMatch(GAP);
    expect(shown(run)).not.toMatch(WILL_NOT_BE_SENT);
    expect(savedEmail()).toBeUndefined();
  });
});

describe('sin los datos del emisor no hay PDF que mandar', () => {
  const skipIssuer: Steps = [[/Razón social/, BACK]];

  it.each<[string, () => Record<string, unknown>]>([
    ['sin email configurado', () => ({})],
    [
      'con el email configurado',
      () => {
        const claveArchivo = join(profile.configDirectory, 'email.clave');

        writeFileSync(claveArchivo, 'contraseña-ficticia\n', { mode: 0o600 });

        return { email: { claveArchivo, puerto: server.port, servidor: '127.0.0.1', usuario: SENDER } };
      },
    ],
  ])('%s: no ofrece nada y dice una vez que no va a salir', async (_name, extra) => {
    configure({ emisor: {}, ...extra() });

    const steps: Steps = [...skipIssuer, EMIT];
    const run = await runCommand([...FC_ARGS, '--email', TO], { steps });

    expectFinished(run, steps);
    expect(run.requests).toHaveLength(1);
    expect(delivered()).toBe(0);
    expect(shown(run).match(NEEDS_PDF)).toHaveLength(1);
    expect(stripAnsi(run.before.join(''))).toMatch(/lleva el PDF/);
  });
});

const ITEM = {
  concepto: 'servicios',
  ivaReceptor: 'consumidor-final',
  montoTotal: 1000,
  tipoDocumento: 'consumidor-final',
};

function writeVouchers(...items: ReadonlyArray<Record<string, unknown>>): string {
  const path = join(profile.configDirectory, 'comprobantes.json');
  const written = items.map((item) => ({ ...ITEM, ...item }));

  writeFileSync(path, JSON.stringify(written.length === 1 ? written[0] : written));

  return path;
}

const fileSteps = (path: string): Steps => [
  [/Qué comprobante querés emitir/, 'Facturas'],
  [/Qué factura/, 'Factura C'],
  [/archivo/i, path],
];
const fileFlow = () => runFileLoadFlow(createInteractiveSession({}));
const PDF_ANSWERS: Steps = [
  [/Descripción/, ''],
  [/Nombre o razón social/, ''],
  [/Domicilio del receptor/, ''],
  [/Condición de venta/, 'Omitir'],
];

describe('un lote: una sola oferta', () => {
  const two = () => writeVouchers({ email: TO }, { email: TO, montoTotal: 2000 });

  it.each<[string, (steps: Steps) => Promise<OnePathRun>, () => Steps, string]>([
    ['--cargar', (steps) => runCommand(['fc', '--cargar', two()], { steps }), () => [], 'Sí'],
    ['"Cargar un archivo"', (steps) => runAssistant(fileFlow, { steps }), () => fileSteps(two()), 'Sí'],
  ])('%s: configura, manda los dos y no dice que no salió', async (_name, execute, before) => {
    const steps: Steps = [...before(), ...setup(), [QUESTION, 'Sí, emitir ahora']];
    const run = await execute(steps);

    expectFinished(run, steps);
    expect(offers(run)).toBe(1);
    expect(delivered()).toBe(2);
    // El aviso de la vista previa ya no es cierto: en el resultado no sale.
    expect(warned).toEqual([false, false]);
  });

  it('"Cargar un archivo" sin configurarlo: emite los dos y lo dice una vez', async () => {
    const steps: Steps = [...fileSteps(two()), NO, [QUESTION, 'Sí, emitir ahora']];
    const run = await runAssistant(fileFlow, { steps });

    expectFinished(run, steps);
    expect(run.requests).toHaveLength(2);
    expect(delivered()).toBe(0);
    expect(shown(run).match(new RegExp(WILL_NOT_BE_SENT, 'g'))).toHaveLength(1);
  });

  it('con la config completa y sin el archivo de la contraseña, al reescribirlo no dice que no salió', async () => {
    configure({
      email: {
        claveArchivo: join(profile.configDirectory, 'email.clave'),
        puerto: server.port,
        servidor: '127.0.0.1',
        usuario: SENDER,
      },
    });

    const steps: Steps = [...fileSteps(two()), ...setup(), [QUESTION, 'Sí, emitir ahora']];
    const run = await runAssistant(fileFlow, { steps });

    expectFinished(run, steps);
    expect(delivered()).toBe(2);
    expect(warned).toEqual([false, false]);
  });
});

describe('"Cargar un archivo" con un comprobante', () => {
  it('configura y manda', async () => {
    const steps: Steps = [...fileSteps(writeVouchers({ email: TO })), ...setup(), EMIT, ...PDF_ANSWERS];
    const run = await runAssistant(fileFlow, { steps });

    expectFinished(run, steps);
    expect(delivered()).toBe(1);
  });

  it('con "Ahora no" no vuelve a ofrecer al volver a "¿Emitimos?"', async () => {
    const steps: Steps = [
      ...fileSteps(writeVouchers({ email: TO })),
      NO,
      [QUESTION, 'No, editar datos'],
      [/Qué datos cambiamos/, []],
      DO_NOT_EMIT,
    ];
    const run = await runAssistant(fileFlow, { steps });

    expectFinished(run, steps);
    expect(offers(run)).toBe(1);
    expect(existsSync(join(profile.configDirectory, 'email.clave'))).toBe(false);
  });
});
