import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type * as Nodemailer from 'nodemailer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { setDebugOutput } from '../../../lib/debug/debug-log';
import {
  createSelfSignedCertificate,
  OPENSSL_WARM_UP_TIMEOUT_MS,
  removeSelfSignedCertificates,
} from '../../../lib/security/__tests__/self-signed-certificate';
import { BACK } from '../../../modules/interactive/wizard';
import { tryOpenUrl } from '../../../services/browser/open-url';
import { startSmtpServer, type TestSmtpServer } from '../../../services/email/__tests__/smtp-server.fixture';
import { mailDrafter } from '../../../services/email/mail-draft';
import { mockPdfRender } from '../../../testing/pdf-renderer';
import { stripAnsi } from '../../../ui';
import { CLIENT_CUIT, CLOCK_ASSISTANT_CONFIG, sdk } from '../../__tests__/clock.fixture';
import { openLocalVoucherRecords } from '../../local-records';
import { createProgram } from '../../program';
import { runFileLoadFlow } from '../file-load.flow';
import { runNoteFlow } from '../note.flow';
import * as prompts from '../prompts';
import { runRepeatFlow } from '../repeat.flow';
import { createInteractiveSession } from '../session';

import { EXIT, MENU, plain, runMenu, useAssistantInterruptionFixture } from './assistant-interruption.fixture';
import {
  EMIT,
  EMIT_WITH_PDF,
  expectFinished,
  FA_STEPS,
  FC_STEPS,
  FE_STEPS,
  invoiceFlow,
  NO_OPTIONALS,
  NOTE_E_STEPS,
  noteFlow,
  type OnePathRun,
  over,
  productionInvoiceFlow,
  receiptFlow,
  repeatFlow,
  runAssistant,
  SERVICES,
  TO_INVOICE,
} from './one-path.fixture';
import { ctrlC, type Steps } from './one-path.prompts';
import { KEEP, KEEP_EXPORT_ITEMS } from './script';

/**
 * El email en el asistente, por los flujos enteros: un ARCA falso, el envío real por SMTP y un servidor de email en
 * esta computadora.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../batch-review', async () => {
  const { closeBatchResult, keepWholeBatch } = await import('../../commands/__tests__/batch-review.fake');

  return { reviewBatch: keepWholeBatch, reviewBatchResult: closeBatchResult };
});
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../../../services/browser/open-url', () => ({ openUrl: vi.fn(), tryOpenUrl: vi.fn(async () => true) }));
vi.mock('../../../services/clipboard/clipboard', () => ({
  copyFileToClipboard: vi.fn(() => true),
  copyToClipboard: vi.fn(() => true),
}));
vi.mock('../../../services/email/mail-draft', () => ({ mailDrafter: { open: vi.fn() } }));
vi.mock('../../../services/arca/wsfe-status', async () => ({
  fetchWsfeServerStatus: vi.fn(async () => ({ app: 'OK', auth: 'OK', db: 'OK' })),
}));
vi.mock('../../../services/arca/wsfex-status', async () => ({
  fetchWsfexServerStatus: vi.fn(async () => ({ app: 'OK', auth: 'OK', db: 'OK' })),
}));
vi.mock('../prompts', async (original) => {
  const base = (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>());

  // La contraseña de la guía se responde como cualquier texto.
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
const OTHER = 'otro@ficticia.test';

const profile = useAssistantInterruptionFixture();
let certificate: { cert: string; key: string };
let server: TestSmtpServer;

function configure(email: Record<string, unknown> | null = {}): void {
  const claveArchivo = join(profile.configDirectory, 'email.clave');

  writeFileSync(claveArchivo, 'contraseña-ficticia\n', { mode: 0o600 });
  profile.writeConfig(
    profile.configWith(profile.healthy, {
      ...CLOCK_ASSISTANT_CONFIG,
      emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' },
      pdfCarpeta: join(profile.configDirectory, 'pdf'),
      ...(email
        ? { email: { claveArchivo, puerto: server.port, servidor: '127.0.0.1', usuario: SENDER, ...email } }
        : {}),
    }),
  );
}

const delivered = () => server.lines.filter((line) => line === '.').length;
const recipients = () => server.lines.filter((line) => line.startsWith('RCPT TO')).join(' ');
const shown = (run: OnePathRun) => stripAnsi([...run.before, ...run.after].join('')).replace(/[│┃║╏╎┊▎╭╮╰╯─\s]+/g, ' ');

const PDF_ANSWERS: Steps = [
  [/Descripción/, ''],
  [/Nombre o razón social/, ''],
  [/Domicilio del receptor/, ''],
  [/Condición de venta/, 'Omitir'],
];
const ASK = /¿Se lo mandamos al cliente\?/;
const ADDRESS = /^Email/;
const FINAL_CONSUMER: Steps = [[/Condición frente al IVA/, 'Consumidor final']];
const DRAFT = [ASK, 'Abrir un borrador en tu correo'] as const;
const openDraft = vi.mocked(mailDrafter.open);

beforeAll(() => {
  const { certPath, keyPath } = createSelfSignedCertificate(30);

  certificate = { cert: readFileSync(certPath, 'utf8'), key: readFileSync(keyPath, 'utf8') };
  trusted.ca = certificate.cert;
}, OPENSSL_WARM_UP_TIMEOUT_MS);

afterAll(removeSelfSignedCertificates);

beforeEach(async () => {
  server = await startSmtpServer({ certificate });
  configure();
  mockPdfRender(async () => new Uint8Array([1, 2, 3]));
  openDraft.mockReset().mockResolvedValue({ attached: true });
});

afterEach(async () => {
  await server.close();
});

async function emit(steps: Steps, options: { onAsk?: (message: string) => void } = {}) {
  const run = await runAssistant(invoiceFlow, { steps, ...options });

  expectFinished(run, steps);
  expect(run.requests).toHaveLength(1);

  return run;
}

async function addClient(...args: readonly string[]): Promise<void> {
  await createProgram().parseAsync([
    ...['node', 'arcli', 'clientes', 'agregar'],
    ...args,
    '--email',
    TO,
    '--email',
    OTHER,
  ]);
}

const FC = [...FC_STEPS, EMIT_WITH_PDF, ...PDF_ANSWERS] as const;

describe('al emitir, por WhatsApp', () => {
  const open = vi.mocked(tryOpenUrl);
  const chat = () => new URL(String(open.mock.calls[0]?.[0]));

  beforeEach(() => {
    open.mockClear();
  });

  const saveAndEmit = async (flow: () => Promise<unknown>) => {
    await createProgram().parseAsync([
      ...['node', 'arcli', 'clientes', 'agregar', '--cuit', String(CLIENT_CUIT), '--nombre', 'ACME SA', '--ir-ri'],
      ...['--telefono', '11 4444-5555'],
    ]);

    const steps: Steps = [
      ...FA_STEPS.slice(0, 3),
      [/¿Usamos sus datos\?/, 'Sí'],
      ...SERVICES,
      NO_OPTIONALS,
      EMIT_WITH_PDF,
      ...PDF_ANSWERS,
      [ASK, 'Mandar por WhatsApp'],
    ];
    const run = await runAssistant(flow, { steps });

    expectFinished(run, steps);

    return run;
  };

  it('en producción abre el chat del teléfono de la ficha y no manda ningún email', async () => {
    const run = await saveAndEmit(productionInvoiceFlow);

    expect(open).toHaveBeenCalledTimes(1);
    expect(chat().pathname).toBe('/5491144445555');
    expect(shown(run)).toContain('El PDF quedó copiado: pegalo en el chat');
    expect(delivered()).toBe(0);
  });

  it('en testing no usa el de la ficha: elegís el chat y lo dice en una frase', async () => {
    const run = await saveAndEmit(invoiceFlow);

    expect(chat().pathname).toBe('/');
    expect(chat().searchParams.get('text')).toContain('[PRUEBA]');
    expect(shown(run)).toContain('una prueba no le llega a tu cliente');
    expect(shown(run).match(/Es de testing/g)).toHaveLength(1);
  });

  it('en la E también se ofrece', async () => {
    await emit([...FE_STEPS, EMIT_WITH_PDF, [ASK, 'Mandar por WhatsApp']]);

    expect(chat().pathname).toBe('/');
  });
});

describe('al emitir', () => {
  it('con "Sí" pide la dirección y lo manda una vez, con el aviso de testing', async () => {
    const run = await emit([...FC, [ASK, 'Mandar por email'], [ADDRESS, `${TO}, ${OTHER}`]]);

    expect(delivered()).toBe(1);
    expect(recipients()).toContain(TO);
    expect(recipients()).toContain(OTHER);
    expect(shown(run)).toContain(`Enviado a ${TO}, ${OTHER}`);
    expect(shown(run)).toContain('testing');
  });

  it('con `email.copia`, la copia propia le llega oculta', async () => {
    configure({ copia: true });
    await emit([...FC, [ASK, 'Mandar por email'], [ADDRESS, TO]]);

    expect(recipients()).toBe(`RCPT TO:<${TO}> RCPT TO:<${SENDER}>`);
    expect(server.lines.filter((line) => /^(b?cc|to):/i.test(line))).toEqual([`To: ${TO}`]);
  });

  it('en la E también pregunta', async () => {
    await emit([...FE_STEPS, EMIT_WITH_PDF, [ASK, 'Mandar por email'], [ADDRESS, TO]]);

    expect(delivered()).toBe(1);
  });

  it.each<[string, () => Promise<unknown>, readonly string[]]>([
    ['en producción, la de la ficha del cliente', productionInvoiceFlow, [TO, OTHER]],
    ['en testing, la propia y no la del cliente', invoiceFlow, [SENDER]],
  ])('escribe la dirección: %s', async (_name, flow, expected) => {
    await addClient('--cuit', String(CLIENT_CUIT), '--nombre', 'ACME SA', '--ir-ri');

    const steps: Steps = [
      ...FA_STEPS.slice(0, 3),
      [/¿Usamos sus datos\?/, 'Sí'],
      ...SERVICES,
      NO_OPTIONALS,
      EMIT_WITH_PDF,
      ...PDF_ANSWERS,
      [ASK, 'Mandar por email'],
      [ADDRESS, KEEP],
    ];
    const run = await runAssistant(flow, { steps });

    expectFinished(run, steps);
    expect(recipients().match(/<[^>]+>/g)).toEqual(expected.map((address) => `<${address}>`));
  });

  it('valida la dirección ahí mismo', async () => {
    await emit([
      ...FC,
      [ASK, 'Mandar por email'],
      [
        ADDRESS,
        {
          answer: TO,
          rejected: [
            ['ana', /no es un email válido/],
            ['', /Escribí un email/],
          ],
        },
      ],
    ]);

    expect(delivered()).toBe(1);
  });

  it('con "No" no manda ni dice nada más', async () => {
    const run = await emit([...FC, [ASK, 'No']]);

    expect(delivered()).toBe(0);
    expect(shown(run)).not.toContain('No se mandó el email');
  });

  it.each([
    ['Esc en la pregunta', [[ASK, BACK]] as Steps],
    [
      'Esc en la dirección',
      [
        [ASK, 'Mandar por email'],
        [ADDRESS, BACK],
      ] as Steps,
    ],
  ])('%s: no manda y dice que el comprobante está emitido', async (_name, steps) => {
    const run = await emit([...FC, ...steps]);

    expect(delivered()).toBe(0);
    expect(shown(run)).toContain('No se mandó nada. El comprobante ya quedó emitido.');
  });

  it.each<[string, RegExp, Steps]>([
    ['la pregunta', ASK, []],
    ['la dirección', ADDRESS, [[ASK, 'Mandar por email']]],
  ])('Ctrl+C en %s: no manda y dice que el comprobante está emitido', async (_name, cut, steps) => {
    const run = await runAssistant(invoiceFlow, {
      onAsk: (message) => {
        if (cut.test(message)) {
          throw ctrlC();
        }
      },
      steps: [...FC, ...steps],
    });

    expect(run.error).toBeUndefined();
    expect(delivered()).toBe(0);
    expect(shown(run)).toContain('No se mandó nada. El comprobante ya quedó emitido.');
  });

  it('una falla se muestra como con --email, sin decir que no se emitió', async () => {
    await server.close();
    server = await startSmtpServer({ certificate, replies: { AUTH: '535 no' } });
    configure();

    const run = await emit([...FC, [ASK, 'Mandar por email'], [ADDRESS, TO]]);

    expect(shown(run)).toMatch(/email no enviado/i);
    expect(shown(run)).toContain('arcli email enviar');
    expect(shown(run)).not.toContain('No se emitió nada');
  });

  it('sin PDF no pregunta', async () => {
    const run = await emit([...FC_STEPS, EMIT]);

    expect(shown(run)).not.toMatch(/email/i);
  });

  it('si el PDF falla no pregunta', async () => {
    mockPdfRender(async () => {
      throw new Error('no se pudo abrir la fuente');
    });

    const run = await emit([...FC]);

    expect(shown(run)).not.toMatch(/mandamos por email/i);
  });
});

const fileFlow = () => runFileLoadFlow(createInteractiveSession({}));

function fileSteps(...items: ReadonlyArray<Record<string, unknown>>): Steps {
  const path = join(profile.configDirectory, 'comprobantes.json');
  const written = items.map((item) => ({
    concepto: 'servicios',
    ivaReceptor: 'consumidor-final',
    montoTotal: 1000,
    tipoDocumento: 'consumidor-final',
    ...item,
  }));

  writeFileSync(path, JSON.stringify(written.length === 1 ? written[0] : written));

  return [
    [/Qué comprobante querés emitir/, 'Facturas'],
    [/Qué factura/, 'Factura C'],
    [/archivo/i, path],
  ];
}

describe('sin email configurado: el borrador', () => {
  beforeEach(() => configure(null));

  // "Email no enviado", el título del error, sí.
  const notSaidSent = (run: OnePathRun) => expect(shown(run)).not.toMatch(/(?<!no )enviado/i);

  it.each<[string, Steps]>([
    ['A, B o C', [...FC]],
    ['la E', [...FE_STEPS, EMIT_WITH_PDF]],
  ])('%s: lo abre con la dirección escrita y el PDF, sin mandar nada', async (_name, steps) => {
    const run = await emit([...steps, DRAFT, [ADDRESS, TO]]);

    expect(openDraft).toHaveBeenCalledTimes(1);
    expect(openDraft.mock.calls[0]?.[0]).toMatchObject({
      attachmentPaths: [expect.stringMatching(/\.pdf$/)],
      subject: expect.stringContaining('[PRUEBA]'),
      to: [TO],
    });
    expect(shown(run)).toContain('ARCLI abrió el borrador en Mail');
    expect(delivered()).toBe(0);
    notSaidSent(run);
  });

  it('con "No", marcado, no abre nada', async () => {
    await emit([...FC, [ASK, 'No']]);

    expect(openDraft).not.toHaveBeenCalled();
  });

  it.each<[string, Steps]>([
    ['Esc en la pregunta', [[ASK, BACK]]],
    ['Esc en la dirección', [DRAFT, [ADDRESS, BACK]]],
    [
      'la guía del automático sin terminar',
      [
        [ASK, 'Configurar el envío automático'],
        [/Desde qué email/, BACK],
      ],
    ],
  ])('%s: no abre nada', async (_name, steps) => {
    const run = await emit([...FC, ...steps]);

    expect(openDraft).not.toHaveBeenCalled();
    expect(delivered()).toBe(0);
    expect(shown(run)).toContain('No se mandó nada. El comprobante ya quedó emitido.');
  });

  it('Ctrl+C en la dirección: no abre nada', async () => {
    const run = await runAssistant(invoiceFlow, {
      onAsk: (message) => {
        if (ADDRESS.test(message)) {
          throw ctrlC();
        }
      },
      steps: [...FC, DRAFT],
    });

    expect(openDraft).not.toHaveBeenCalled();
    expect(run.requests).toHaveLength(1);
    expect(run.error).toBeUndefined();
    expect(shown(run)).toContain('No se mandó nada. El comprobante ya quedó emitido.');
  });

  it('si no se abre, dice por qué y dónde está el PDF, con el comprobante emitido', async () => {
    const lines: string[] = [];

    onTestFinished(() => setDebugOutput(undefined));
    setDebugOutput((line) => lines.push(line));
    openDraft.mockRejectedValue(new Error('el sistema no encontró un programa de correo.'));

    const run = await emit([...FC, DRAFT, [ADDRESS, TO]]);

    expect(shown(run)).toContain('No se pudo abrir el borrador: el sistema no encontró un programa de correo.');
    expect(lines.filter((line) => line.includes(' error '))).toHaveLength(1);
    expect(shown(run)).toContain('adjuntá el PDF');
    expect(shown(run).replaceAll(' ', '')).toContain(String(openDraft.mock.calls[0]?.[0].attachmentPaths[0]));
    notSaidSent(run);
  });

  it.each<[string, () => Promise<unknown>, string]>([
    ['en testing arranca vacío, aunque la ficha tenga email', invoiceFlow, ''],
    ['en producción propone el de la ficha', productionInvoiceFlow, `${TO}, ${OTHER}`],
  ])('sin cuenta, la dirección %s', async (_name, flow, proposed) => {
    await addClient('--cuit', String(CLIENT_CUIT), '--nombre', 'ACME SA', '--ir-ri');

    const written = vi.spyOn(prompts, 'askTextStep');
    const steps: Steps = [
      ...FA_STEPS.slice(0, 3),
      [/¿Usamos sus datos\?/, 'Sí'],
      ...SERVICES,
      NO_OPTIONALS,
      EMIT_WITH_PDF,
      ...PDF_ANSWERS,
      DRAFT,
      [ADDRESS, TO],
    ];
    const run = await runAssistant(flow, { steps });

    expectFinished(run, steps);
    expect(written.mock.calls.find(([message]) => ADDRESS.test(message))?.[1]).toMatchObject({
      previousAnswer: proposed,
    });
    written.mockRestore();
  });

  it.each([
    ['DNI', `${TO}, ${OTHER}`],
    ['pasaporte', ''],
  ])('a un %s con el número del DNI de un cliente propone "%s"', async (document, proposed) => {
    await addClient('--dni', '123456', '--nombre', 'Ana Ficticia', '--ir-cf');

    const written = vi.spyOn(prompts, 'askTextStep');
    const steps: Steps = [
      [/Qué comprobante/, 'Factura C'],
      [/A quién/, `Con ${document}`],
      [/^(DNI|Pasaporte) del receptor/, '123456'],
      ...(document === 'DNI' ? [[/¿Usamos sus datos\?/, 'Sí'] as const] : FINAL_CONSUMER),
      ...SERVICES,
      NO_OPTIONALS,
      EMIT_WITH_PDF,
      ...PDF_ANSWERS,
      DRAFT,
      [ADDRESS, TO],
    ];
    const run = await runAssistant(productionInvoiceFlow, { steps });

    expectFinished(run, steps);
    expect(written.mock.calls.find(([message]) => ADDRESS.test(message))?.[1]).toMatchObject({
      previousAnswer: proposed,
    });
    written.mockRestore();
  });

  it('"Configurar el envío automático" corre la guía y lo manda con esa cuenta', async () => {
    await emit([
      ...FC,
      [ASK, 'Configurar el envío automático'],
      [/Desde qué email/, 'Otro'],
      [/Tu email/, SENDER],
      [/Servidor/, '127.0.0.1'],
      [/Puerto/, String(server.port)],
      [/Usuario/, SENDER],
      [/^Contraseña:/, 'una contraseña ficticia'],
      [/email de prueba/, 'Ahora no'],
      [ADDRESS, TO],
    ]);

    expect(delivered()).toBe(1);
    expect(openDraft).not.toHaveBeenCalled();
  });
});

describe('en cada flujo que emite', () => {
  it.each<[string, () => Promise<unknown>, () => Steps]>([
    [
      'recibo',
      receiptFlow,
      () => [
        [/Qué recibo/, 'Recibo C'],
        [/A quién le hacés el recibo/, 'Consumidor final'],
        [/Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '1000'],
        NO_OPTIONALS,
        EMIT_WITH_PDF,
        ...PDF_ANSWERS,
      ],
    ],
    [
      'nota de crédito',
      noteFlow('credito'),
      () => [
        ...over('Factura C', TO_INVOICE),
        [/Total o parcial/, 'Anular el total'],
        NO_OPTIONALS,
        EMIT_WITH_PDF,
        ...PDF_ANSWERS,
      ],
    ],
    ['nota de crédito E', noteFlow('credito'), () => [...NOTE_E_STEPS, EMIT_WITH_PDF]],
    [
      'repetir',
      repeatFlow,
      () => [
        [/Qué comprobante querés repetir/, 'Factura C'],
        [/Cuál repetimos/, '00003-00000041'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Un solo día'],
        NO_OPTIONALS,
        EMIT_WITH_PDF,
        ...PDF_ANSWERS,
      ],
    ],
    ['cargar un archivo', fileFlow, () => [...fileSteps({}), EMIT_WITH_PDF, ...PDF_ANSWERS]],
  ])('%s: ofrece mandarlo', async (_name, flow, steps) => {
    const script: Steps = [...steps(), [ASK, 'Mandar por email'], [ADDRESS, TO]];
    const run = await runAssistant(flow, { steps: script });

    expectFinished(run, script);
    expect(delivered()).toBe(1);
  });

  it('con "email" en el archivo lo manda sin volver a preguntar', async () => {
    // Con "email" va siempre el PDF: no hay dos formas de emitir.
    const script: Steps = [...fileSteps({ email: TO }), EMIT, ...PDF_ANSWERS];
    const run = await runAssistant(fileFlow, { steps: script });

    expectFinished(run, script);
    expect(delivered()).toBe(1);
    expect(shown(run)).not.toContain('¿Lo mandamos');
  });

  it('un lote no pregunta', async () => {
    const script: Steps = [...fileSteps({}, { montoTotal: 2000 }), [/Emitimos los 2/, 'Sí']];
    const run = await runAssistant(fileFlow, { steps: script });

    expect(run.error).toBeUndefined();
    expect(run.asked.join()).not.toMatch(/email/i);
    expect(delivered()).toBe(0);
  });
});

describe('notas E y "Repetir" E: la dirección de la ficha del cliente de la que se copian', () => {
  const production = () => createInteractiveSession({ produccion: true });

  /** La E 00003-00000001, emitida al cliente guardado, y ARCA devolviéndola con su CAE. */
  async function emitToSavedClient(): Promise<void> {
    await addClient('--pais-destino', '212', '--nombre', 'ACME LLC', '--domicilio', '123 Main St', '--alias', 'acme');
    sdk.wsfex.getLastCmp.mockResolvedValue({
      FEXGetLast_CMPResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResult_LastCMP: { Cbte_nro: 0 } },
    });
    await createProgram().parseAsync([
      ...['node', 'arcli', 'fe', '--cliente', 'acme', '--item', '|Consultoría|1|1500|unidades', '--moneda', 'PES'],
      ...['--punto-venta', '3', '--produccion', '--emitir'],
    ]);

    const { cae } = (await openLocalVoucherRecords(production().runtime).findByNumber({
      numero: 1,
      puntoVenta: 3,
      tipo: 19,
    }))!;
    const consulted = await sdk.wsfex.getCmp();

    consulted.FEXGetCMPResult.FEXResultGet.Cae = cae;
    sdk.wsfex.getCmp.mockResolvedValue(consulted);
    sdk.wsfex.getLastCmp.mockResolvedValue({
      FEXGetLast_CMPResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResult_LastCMP: { Cbte_nro: 1 } },
    });
  }

  it.each<[string, () => Promise<unknown>, Steps]>([
    ['nota E', () => runNoteFlow(production(), 'debito'), NOTE_E_STEPS],
    [
      'repetir E',
      () => runRepeatFlow(production()),
      [
        [/Qué comprobante querés repetir/, 'Factura de exportación E'],
        [/Cuál repetimos/, '00003-00000001'],
        ...KEEP_EXPORT_ITEMS,
        [/Fecha de pago/, ''],
        NO_OPTIONALS,
      ],
    ],
  ])('%s', async (_name, flow, steps) => {
    await emitToSavedClient();

    const script: Steps = [...steps, EMIT_WITH_PDF, [ASK, 'Mandar por email'], [ADDRESS, KEEP]];
    const run = await runAssistant(flow, { steps: script });

    expectFinished(run, script);
    expect(recipients()).toContain(TO);
    // La nota y la repetida no quedan vinculadas: solo se propone la dirección.
    expect(run.requests).toHaveLength(1);
  });
});

describe('Ctrl+C mientras se manda', () => {
  const emitting: Steps = [[MENU, 'Emitir factura'], ...FC, [ASK, 'Mandar por email'], [ADDRESS, TO], EXIT];
  const fromList: Steps = [
    [MENU, 'Consultas'],
    [/consult/i, 'Mis comprobantes'],
    [/Qué comprobantes querés consultar/, 'Factura C'],
    [/Qué factura C querés ver/, '00003-00000041'],
    [/¿Qué hacemos con este comprobante/, 'Mandar por email'],
    [/Descripción/, ''],
    [/Condición de venta/, 'Omitir'],
    [/¿Mandamos el email igual/, 'Sí, mandarlo'],
    [ADDRESS, TO],
    [/Qué factura C querés ver/, BACK],
    [/consult/i, 'Volver al menú'],
    EXIT,
  ];

  /** Un servidor que se queda callado en `silent`, y un Ctrl+C cuando ya recibió `received`. */
  async function cutWhileSending(steps: Steps, silent: 'AUTH' | 'FIN', received: (line: string) => boolean) {
    await server.close();
    server = await startSmtpServer({ certificate, replies: { [silent]: null } });
    configure();

    let cut: Promise<unknown> = Promise.resolve();
    const run = await runMenu(steps, {
      onAsk: (message) => {
        if (ADDRESS.test(message)) {
          cut = vi
            .waitFor(() => expect(server.lines.some(received)).toBe(true), { interval: 5, timeout: 5000 })
            .then(() => process.emit('SIGINT', 'SIGINT'));
        }
      },
    });

    await cut;
    expectFinished(run, steps);
    expect(process.kill).not.toHaveBeenCalled();

    return plain(run.output);
  }

  it.each<[string, Steps]>([
    ['al emitir', emitting],
    ['desde uno ya emitido', fromList],
  ])('%s, antes de entregarlo: dice que no salió y el asistente sigue', async (_name, steps) => {
    const output = await cutWhileSending(steps, 'AUTH', (line) => line.startsWith('AUTH'));

    expect(delivered()).toBe(0);
    expect(output).toMatch(/email no enviado/i);
    expect(output).not.toMatch(/puede haber salido/i);
  });

  it.each<[string, Steps]>([
    ['al emitir', emitting],
    ['desde uno ya emitido', fromList],
  ])('%s, con el email ya entregado al servidor: dice que puede haber salido', async (_name, steps) => {
    const output = await cutWhileSending(steps, 'FIN', (line) => line === '.');

    expect(delivered()).toBe(1);
    expect(output).toMatch(/puede haber salido/i);
    expect(output).not.toMatch(/email no enviado/i);
  });
});
