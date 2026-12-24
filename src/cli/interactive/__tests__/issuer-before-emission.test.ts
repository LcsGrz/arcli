import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfigService } from '../../../modules/config/config.service';
import { BACK } from '../../../modules/interactive/wizard';
import type { InvoicePdfData } from '../../../modules/pdf/pdf.types';
import { openSqliteVoucherRecordStore } from '../../../services/data';
import { systemClock } from '../../../services/time/system-clock';
import { mockPdfRender } from '../../../testing/pdf-renderer';
import { stripAnsi } from '../../../ui';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { answerAssociated, CLIENT_CUIT, CLOCK_ASSISTANT_CONFIG, sdk } from '../../__tests__/clock.fixture';
import { serializeCliError } from '../../error-output';
import { runFileLoadFlow } from '../file-load.flow';
import { runInvoiceFlow } from '../invoice.flow';
import { resetUnsavedIssuer } from '../issuer';
import { withOutputGuard } from '../output-guard';
import { createInteractiveSession } from '../session';

import {
  EMIT,
  EMIT_WITH_PDF,
  expectFinished,
  FC_ARGS,
  FC_STEPS,
  FE_ARGS,
  FE_STEPS,
  invoiceFlow,
  NO_EMAIL,
  NO_OPTIONALS,
  NOTE_E_STEPS,
  noteEArgs,
  noteFlow,
  type OnePathRun,
  over,
  receiptFlow,
  repeatFlow,
  RI_ARGS,
  runAssistant,
  runCommand,
  TO_INVOICE,
  useOnePathFixture,
} from './one-path.fixture';
import { ctrlC, type Steps } from './one-path.prompts';
import { KEEP_EXPORT_ITEMS } from './script';

/**
 * Con el PDF pedido y sin los datos del emisor, se piden antes de emitir y se guardan en la config (el PDF fallaba
 * después, con el comprobante ya emitido). Por el comando y por el asistente, con el SDK de ARCA falso.
 *
 * Las preguntas del emisor no van en el guion de cada flujo: las responde `issuer.answer` y quedan en `issuer.events`
 * con "¿Emitimos?", así se ve qué se pidió, en qué orden y si ya se había emitido. El texto exacto de esas preguntas,
 * si hay una opción "Seguir sin PDF" además de Esc y si se confirma antes de guardar no los fija este archivo.
 */

type IssuerField = 'domicilio' | 'inicioActividades' | 'razonSocial';

const issuer = vi.hoisted(() => ({
  /** Qué se hace con las preguntas del emisor: responderlas, Esc (o "Seguir sin PDF") o Ctrl+C. */
  answer: 'completar' as 'completar' | 'ctrl-c' | 'omitir',
  events: [] as string[],
  /** Lo que dice la ayuda de Esc en cada pregunta del emisor. */
  escapes: [] as Array<string | undefined>,
  /** Las opciones de cada "¿Emitimos?". */
  offered: [] as string[][],
  /** Las respuestas de las primeras preguntas, en orden; después, `answer`. */
  queue: [] as Array<'completar' | 'ctrl-c' | 'omitir'>,
  /** El validador de cada pregunta: devuelve `true` o el error que se ve. */
  validators: {} as Partial<Record<string, (value: string) => string | true>>,
}));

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
vi.mock('../prompts', async (original) => {
  const actual = await original<typeof import('../prompts')>();
  const base = (await import('./one-path.prompts')).scriptedPrompts(actual);
  const SKIP_PDF = /seguir sin/i;

  type AskText = typeof actual.askTextStep;

  const text =
    (ask: AskText): AskText =>
    async (message, options) => {
      const field = issuerField(message);

      if (!field) {
        return ask(message, options);
      }

      noteEvent(field);
      issuer.validators[field] = options?.validate as (value: string) => string | true;

      issuer.escapes.push(options?.escapeLabel);
      const answer = issuer.queue.shift() ?? issuer.answer;

      if (answer === 'ctrl-c') {
        throw ctrlC();
      }

      return answer === 'omitir' ? BACK : ISSUER_ANSWERS[field];
    };
  /** Una lista del guion, salvo que ofrezca seguir sin PDF: ahí responde `issuer.answer`. */
  const choice =
    <A extends readonly unknown[], R>(ask: (...args: A) => R) =>
    async (...args: A): Promise<Awaited<R>> => {
      const [message, choices] = args as unknown as [string, ReadonlyArray<{ name?: string; value?: unknown }>];

      if (/Emitimos/.test(message)) {
        noteEvent('¿Emitimos?');
        issuer.offered.push(choices.map(({ name }) => name ?? ''));
      } else if (choices.some(({ name }) => SKIP_PDF.test(name ?? ''))) {
        if (issuer.answer === 'ctrl-c') {
          throw ctrlC();
        }

        return choices.find(({ name }) => name && SKIP_PDF.test(name) === (issuer.answer === 'omitir'))
          ?.value as Awaited<R>;
      }

      return await ask(...args);
    };

  return {
    ...base,
    askText: text(base.askText as AskText),
    askTextStep: text(base.askTextStep),
    chooseOne: choice(base.chooseOne),
    chooseStep: choice(base.chooseStep),
    // Si se confirma antes de guardar, se guarda.
    confirm: async (...args: Parameters<typeof actual.confirm>) =>
      /Guardamos estos datos/.test(args[0]) || base.confirm(...args),
  } as typeof actual;
});

const ISSUER_ANSWERS: Readonly<Record<IssuerField, string>> = {
  domicilio: 'Calle Falsa 123, Rosario',
  inicioActividades: '1/03/2020',
  razonSocial: 'Estudio de Prueba',
};
/** Lo respondido, como queda en la config: es todo lo obligatorio, sin condición de IVA ni Ingresos Brutos. */
const COMPLETE = { ...ISSUER_ANSWERS, inicioActividades: '20200301' };
const ALL_FIELDS = ['razonSocial', 'domicilio', 'inicioActividades'];
/** El emisor que recibe quien dibuja el PDF. */
const DRAWN_ISSUER = {
  domicilioComercial: COMPLETE.domicilio,
  fechaInicioActividades: COMPLETE.inicioActividades,
  razonSocial: COMPLETE.razonSocial,
};

/** La pregunta es de un dato del emisor, no del receptor ni del cliente de la E. */
function issuerField(message: string): IssuerField | undefined {
  if (/receptor|cliente/i.test(message)) {
    return undefined;
  }

  if (/raz[oó]n social/i.test(message)) {
    return 'razonSocial';
  }

  if (/domicilio/i.test(message)) {
    return 'domicilio';
  }

  return /inicio de actividades/i.test(message) ? 'inicioActividades' : undefined;
}

const emissions = () => sdk.wsfe.createVoucher.mock.calls.length + sdk.wsfex.authorize.mock.calls.length;

function noteEvent(name: string): void {
  issuer.events.push(emissions() > 0 ? `${name} (ya emitido)` : name);
}

const profile = useOnePathFixture();
/** Lo que recibió quien dibuja cada PDF. */
let drawn: InvoicePdfData[] = [];

beforeEach(() => {
  issuer.answer = 'completar';
  issuer.events = [];
  issuer.validators = {};
  issuer.escapes = [];
  issuer.offered = [];
  issuer.queue = [];
  resetUnsavedIssuer();
  drawn = [];
  mockPdfRender(async (data) => {
    drawn.push(data);

    return new Uint8Array([1]);
  });
  configure();
});

const offersPdf = () => issuer.offered.map((names) => names.some((name) => /generar el PDF/.test(name)));

/** El aviso de `avisos`, no el error del PDF, que empieza igual. */
const WARNING = /Sin ellos el PDF no se genera/;

/** Sin datos del emisor y con `pdf` en `nunca`, salvo lo que diga `extra`. */
function configure(extra: Record<string, unknown> = {}): void {
  profile.writeConfig(
    profile.configWith(profile.healthy, {
      ...CLOCK_ASSISTANT_CONFIG,
      emisor: {},
      pdfCarpeta: join(profile.configDirectory, 'pdf'),
      ...extra,
    }),
  );
}

const savedIssuer = () =>
  (JSON.parse(readFileSync(join(profile.configDirectory, 'config.json'), 'utf8')) as { emisor?: object }).emisor;

/** Lo que se vio, sin colores, bordes ni cortes de línea. */
const shown = (run: OnePathRun) =>
  stripAnsi([...run.before, ...run.after].join('')).replace(/[│┃║╏╎┊▎─━╭╮╰╯┌┐└┘\s]+/g, ' ');

const noticesOf = (json: unknown) => (json as { avisos?: string[] }).avisos ?? [];
const ISSUER_NOTICE = /raz[oó]n ?social|datos del emisor/i;

function withoutTerminal(): void {
  process.stdin.isTTY = false;
  process.stdout.isTTY = false;
}

/** Corre con `--json` y devuelve lo que salió por stdout. */
async function runJson(args: readonly string[]): Promise<unknown> {
  const start = profile.stdout.length;
  const run = await runCommand([...args, '--json'], { steps: [] });

  expectFinished(run, []);

  // En una terminal el JSON sale con color.
  return JSON.parse(stripAnsi(profile.stdout.slice(start)));
}

const LOTE_ITEM = {
  concepto: 'servicios',
  ivaReceptor: 'consumidor-final',
  montoTotal: 1000,
  tipoDocumento: 'consumidor-final',
};

/** Un JSON de `--cargar` en la carpeta del test: un comprobante, o un lote si se pasan varios. */
function writeVouchers(...items: ReadonlyArray<Record<string, unknown>>): string {
  const path = join(profile.configDirectory, 'comprobantes.json');
  const vouchers = items.map((item) => ({ ...LOTE_ITEM, ...item }));

  writeFileSync(path, JSON.stringify(vouchers.length === 1 ? vouchers[0] : vouchers), 'utf8');

  return path;
}

const ASSOCIATED = ['--ac', 'fc', '--apv', '3', '--ar', '41', '--afecha', '01/11/2026'];

const COMMANDS: ReadonlyArray<readonly [name: string, args: readonly string[]]> = [
  ['Factura C', FC_ARGS],
  ['Factura A', ['fa', '-m', '1000', '--cs', ...RI_ARGS]],
  ['Nota de crédito C', ['ncc', '-m', '100', '--cs', '--cfinal', ...ASSOCIATED]],
  ['Recibo C', ['rc', '-m', '1000', '--cs', '--cfinal']],
  ['Factura E', FE_ARGS],
  ['Nota de crédito E', noteEArgs('nce')],
];

describe.each(COMMANDS)('comando en una terminal: %s', (_name, args) => {
  it('con --exportar-pdf, los pide antes de "¿Emitimos?", los guarda y el PDF sale con ellos', async () => {
    const run = await runCommand([...args, '--exportar-pdf'], { steps: [EMIT] });

    expect(issuer.events).toEqual([...ALL_FIELDS, '¿Emitimos?']);
    expectFinished(run, [EMIT]);
    expect(run.requests).toHaveLength(1);
    expect(savedIssuer()).toEqual(COMPLETE);
    expect(drawn.map(({ emisor }) => emisor)).toEqual([expect.objectContaining(DRAWN_ISSUER)]);
  });

  // Faltan la condición de IVA y los Ingresos Brutos, que no son obligatorios.
  it('con los tres datos obligatorios cargados, el PDF sale sin pedir nada', async () => {
    configure({ emisor: COMPLETE });

    const run = await runCommand([...args, '--exportar-pdf'], { steps: [EMIT] });

    expectFinished(run, [EMIT]);
    expect(issuer.events).toEqual(['¿Emitimos?']);
    expect(drawn).toHaveLength(1);
  });
});

describe('comando en una terminal', () => {
  it('con pdf = siempre en la config, los pide igual, antes de "¿Emitimos?"', async () => {
    configure({ pdf: 'siempre' });

    const run = await runCommand(FC_ARGS, { steps: [EMIT_WITH_PDF] });

    expect(issuer.events).toEqual([...ALL_FIELDS, '¿Emitimos?']);
    expectFinished(run, [EMIT_WITH_PDF]);
    expect(drawn).toHaveLength(1);
  });

  it('si el PDF se elige recién en "¿Emitimos?", los pide ahí, antes de emitir', async () => {
    const run = await runCommand(FC_ARGS, { steps: [EMIT_WITH_PDF] });

    expect(issuer.events).toEqual(['¿Emitimos?', ...ALL_FIELDS]);
    expectFinished(run, [EMIT_WITH_PDF]);
    expect(run.requests).toHaveLength(1);
    expect(savedIssuer()).toEqual(COMPLETE);
    expect(drawn).toHaveLength(1);
  });

  it('pide solo los que faltan y no toca el que estaba', async () => {
    configure({ emisor: { razonSocial: 'La De Siempre SA' } });

    const run = await runCommand([...FC_ARGS, '--exportar-pdf'], { steps: [EMIT] });

    expect(issuer.events).toEqual(['domicilio', 'inicioActividades', '¿Emitimos?']);
    expectFinished(run, [EMIT]);
    expect(savedIssuer()).toEqual({ ...COMPLETE, razonSocial: 'La De Siempre SA' });
  });

  it('los valida como la config: ni vacíos ni una fecha que no existe', async () => {
    await runCommand([...FC_ARGS, '--exportar-pdf'], { steps: [EMIT] });

    expect(Object.keys(issuer.validators)).toEqual(ALL_FIELDS);
    expect(issuer.validators.razonSocial?.('')).toEqual(expect.any(String));
    expect(issuer.validators.domicilio?.('')).toEqual(expect.any(String));
    expect(issuer.validators.inicioActividades?.('31/02/2020')).toEqual(expect.any(String));
    expect(issuer.validators.inicioActividades?.(ISSUER_ANSWERS.inicioActividades)).toBe(true);
  });

  // En una terminal `--emitir` no hace ninguna pregunta: un script corrido a mano quedaría esperando.
  it('con --emitir no pregunta: emite y lo dice en los avisos', async () => {
    const run = await runCommand([...FC_ARGS, '--exportar-pdf', '--emitir'], { steps: [] });

    expect(issuer.events).toEqual([]);
    expectFinished(run, []);
    expect(run.requests).toHaveLength(1);
    expect(shown(run)).toMatch(ISSUER_NOTICE);
  });

  it.each([
    ['Factura C', FC_ARGS, 'fc 42'],
    ['Factura E', FE_ARGS, 'fe 8'],
  ])('%s: con Esc emite igual, sin PDF, y dice cómo generarlo después', async (_name, args, voucher) => {
    issuer.answer = 'omitir';

    const run = await runCommand([...args, '--exportar-pdf'], { steps: [EMIT] });

    expect(issuer.events).toEqual(['razonSocial', '¿Emitimos?']);
    expectFinished(run, [EMIT]);
    expect(run.requests).toHaveLength(1);
    expect(run.exitCode).toBe(0);
    expect(drawn).toEqual([]);
    expect(shown(run)).toContain(`arcli pdf generar ${voucher}`);
    expect(savedIssuer() ?? {}).toEqual({});
  });

  it.each([
    ['Factura C', FC_ARGS],
    ['Factura E', FE_ARGS],
  ])('%s: Ctrl+C mientras pregunta corta sin emitir ni guardar nada', async (_name, args) => {
    issuer.answer = 'ctrl-c';

    const run = await runCommand([...args, '--exportar-pdf'], { steps: [] });

    expect(issuer.events).toEqual(['razonSocial']);
    expect(run.error).toMatchObject({ name: 'EmissionCancelledError' });
    expect(run.requests).toEqual([]);
    expect(savedIssuer() ?? {}).toEqual({});
  });

  it('si no se pueden guardar, el PDF sale igual con lo respondido y lo avisa', async () => {
    const failure = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });

    for (const method of ['setValue', 'changeValues'] as const) {
      vi.spyOn(ConfigService.prototype, method).mockImplementation(() => {
        throw failure;
      });
    }

    const run = await runCommand([...FC_ARGS, '--exportar-pdf'], { steps: [EMIT] });

    expect(issuer.events).toEqual([...ALL_FIELDS, '¿Emitimos?']);
    expectFinished(run, [EMIT]);
    expect(run.requests).toHaveLength(1);
    expect(drawn.map(({ emisor }) => emisor)).toEqual([expect.objectContaining(DRAWN_ISSUER)]);
    expect(shown(run)).toMatch(/no se pud(o|ieron) guardar/i);
  });
});

describe('comando en una terminal: un lote', () => {
  it('los pide una sola vez para todos', async () => {
    const run = await runCommand(['fc', '--cargar', writeVouchers({}, { montoTotal: 2000 }), '--exportar-pdf'], {
      steps: [EMIT],
    });

    expect(issuer.events).toEqual([...ALL_FIELDS, '¿Emitimos?']);
    expectFinished(run, [EMIT]);
    expect(run.requests).toHaveLength(2);
    expect(drawn.map(({ emisor }) => emisor)).toEqual([
      expect.objectContaining(DRAWN_ISSUER),
      expect.objectContaining(DRAWN_ISSUER),
    ]);
  });

  it('con que uno solo lleve PDF alcanza para pedirlos', async () => {
    const run = await runCommand(['fc', '--cargar', writeVouchers({ pdf: false }, { pdf: true })], { steps: [EMIT] });

    expect(issuer.events).toEqual([...ALL_FIELDS, '¿Emitimos?']);
    expectFinished(run, [EMIT]);
    expect(drawn).toHaveLength(1);
  });

  it('si ninguno lleva PDF no los pide', async () => {
    const run = await runCommand(['fc', '--cargar', writeVouchers({ pdf: false }, { pdf: false })], { steps: [EMIT] });

    expectFinished(run, [EMIT]);
    expect(issuer.events).toEqual(['¿Emitimos?']);
    expect(run.requests).toHaveLength(2);
  });
});

describe('no hay nada que pedir', () => {
  it.each<[string, Record<string, unknown>, readonly string[], Steps[number], number]>([
    ['sin PDF pedido', {}, [], EMIT, 0],
    ['con --sin-pdf, aunque la config diga siempre', { pdf: 'siempre' }, ['--sin-pdf'], EMIT, 0],
    [
      'con pdf = siempre, si se elige emitir sin PDF y los datos están',
      { emisor: COMPLETE, pdf: 'siempre' },
      [],
      EMIT,
      0,
    ],
  ])('comando: %s', async (_name, config, flags, answer, pdfs) => {
    configure(config);

    const run = await runCommand([...FC_ARGS, ...flags], { steps: [answer] });

    expectFinished(run, [answer]);
    expect(issuer.events).toEqual(['¿Emitimos?']);
    expect(run.requests).toHaveLength(1);
    expect(drawn).toHaveLength(pdfs);
  });

  it('asistente: "Sí, emitir ahora" no los pide', async () => {
    const steps = [...FC_STEPS, EMIT];
    const run = await runAssistant(invoiceFlow, { steps });

    expectFinished(run, steps);
    expect(issuer.events).toEqual(['¿Emitimos?']);
    expect(run.requests).toHaveLength(1);
  });
});

describe('sin nadie que responda', () => {
  const FAMILIES = [
    ['Factura C', FC_ARGS],
    ['Factura E', FE_ARGS],
  ] as const;

  it.each(FAMILIES)('%s con --json: la vista previa ya lo dice en `avisos`, sin preguntar', async (_name, args) => {
    const preview = await runJson([...args, '--exportar-pdf']);

    expect(issuer.events).toEqual([]);
    expect(emissions()).toBe(0);
    expect(noticesOf(preview)).toContainEqual(expect.stringMatching(ISSUER_NOTICE));
  });

  it.each(FAMILIES)('%s con --json --emitir: emite, lo dice en `avisos` y no pregunta', async (_name, args) => {
    const issued = await runJson([...args, '--exportar-pdf', '--emitir']);

    expect(issuer.events).toEqual([]);
    expect(emissions()).toBe(1);
    expect(noticesOf(issued)).toContainEqual(expect.stringMatching(ISSUER_NOTICE));
  });

  it.each(FAMILIES)('%s con --json --emitir: `pdf.error` sigue igual y el exit code es 0', async (_name, args) => {
    const issued = await runJson([...args, '--exportar-pdf', '--emitir']);

    expect(issued).toMatchObject({
      estado: 'aprobado',
      pdf: {
        error: {
          codigo: 'PDF_ISSUER_INCOMPLETE',
          mensaje: expect.any(String) as string,
          sugerencia: expect.stringContaining('arcli config establecer emisor.razonSocial') as string,
        },
      },
    });
    expect(process.exitCode).toBe(0);
    expect(savedIssuer() ?? {}).toEqual({});
  });

  it('con --json, pdf = siempre en la config también lo avisa', async () => {
    configure({ pdf: 'siempre' });

    expect(noticesOf(await runJson(FC_ARGS))).toContainEqual(expect.stringMatching(ISSUER_NOTICE));
  });

  it.each<[string, Record<string, unknown>, readonly string[]]>([
    ['sin PDF pedido', {}, []],
    ['con pdf = preguntar, que con --json no genera', { pdf: 'preguntar' }, []],
    ['con los datos cargados', { emisor: COMPLETE }, ['--exportar-pdf']],
  ])('con --json, %s, no avisa nada del emisor', async (_name, config, flags) => {
    configure(config);

    expect(noticesOf(await runJson([...FC_ARGS, ...flags])).filter((text) => ISSUER_NOTICE.test(text))).toEqual([]);
  });

  it('un lote con --json lo dice en los `avisos` de la vista previa', async () => {
    const batch = (await runJson(['fc', '--cargar', writeVouchers({}, {}), '--exportar-pdf'])) as unknown[];

    expect(batch).toHaveLength(2);
    expect(batch.flatMap(noticesOf)).toContainEqual(expect.stringMatching(ISSUER_NOTICE));
  });

  it('en texto y sin terminal, la vista previa lo avisa', async () => {
    withoutTerminal();

    const run = await runCommand([...FC_ARGS, '--exportar-pdf'], { steps: [] });

    expectFinished(run, []);
    expect(run.requests).toEqual([]);
    expect(shown(run)).toMatch(ISSUER_NOTICE);
  });

  it('en texto y sin terminal, --emitir emite sin preguntar', async () => {
    withoutTerminal();

    const run = await runCommand([...FC_ARGS, '--exportar-pdf', '--emitir'], { steps: [] });

    expectFinished(run, []);
    expect(issuer.events).toEqual([]);
    expect(run.requests).toHaveLength(1);
    expect(run.exitCode).toBe(0);
  });
});

/** Lo que el asistente pregunta para el PDF después de emitir, salvo en la E: no cambia. */
const PDF_QUESTIONS: Steps = [
  [/Descripción/, ''],
  [/Nombre o razón social/, ''],
  [/Domicilio del receptor/, ''],
  [/Condición de venta/, 'Omitir'],
  NO_EMAIL,
];

interface AssistantFlow {
  readonly after: Steps;
  readonly flow: () => Promise<unknown>;
  readonly prepare?: () => void;
  readonly steps: () => Steps;
}

const fileFlow = () => runFileLoadFlow(createInteractiveSession({}));
const FILE_STEPS = (...items: ReadonlyArray<Record<string, unknown>>): Steps => [
  [/Qué comprobante querés emitir/, 'Facturas'],
  [/Qué factura/, 'Factura C'],
  [/archivo/i, writeVouchers(...items)],
];

/** Cada flujo del asistente que emite. */
const FLOWS: ReadonlyArray<readonly [string, AssistantFlow]> = [
  ['Emitir factura', { after: PDF_QUESTIONS, flow: invoiceFlow, steps: () => FC_STEPS }],
  ['Emitir factura E', { after: [NO_EMAIL], flow: invoiceFlow, steps: () => FE_STEPS }],
  [
    'Emitir recibo',
    {
      after: PDF_QUESTIONS,
      flow: receiptFlow,
      steps: () => [
        [/Qué recibo/, 'Recibo C'],
        [/A quién le hacés el recibo/, 'Consumidor final'],
        [/Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '1000'],
        NO_OPTIONALS,
      ],
    },
  ],
  [
    'Nota de crédito',
    {
      after: PDF_QUESTIONS,
      flow: noteFlow('credito'),
      steps: () => [...over('Factura C', TO_INVOICE), [/Total o parcial/, 'Anular el total'], NO_OPTIONALS],
    },
  ],
  [
    'Nota de débito',
    {
      after: PDF_QUESTIONS,
      flow: noteFlow('debito'),
      steps: () => [...over('Factura C', TO_INVOICE), [/Monto de la nota de débito/, '100'], NO_OPTIONALS],
    },
  ],
  ['Nota de crédito E', { after: [NO_EMAIL], flow: noteFlow('credito'), steps: () => NOTE_E_STEPS }],
  [
    'Repetir',
    {
      after: PDF_QUESTIONS,
      flow: repeatFlow,
      steps: () => [
        [/Qué comprobante querés repetir/, 'Factura C'],
        [/Cuál repetimos/, '00003-00000041'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Un solo día'],
        NO_OPTIONALS,
      ],
    },
  ],
  [
    'Repetir una E',
    {
      after: [NO_EMAIL],
      flow: repeatFlow,
      steps: () => [
        [/Qué comprobante querés repetir/, 'Factura de exportación E'],
        [/Cuál repetimos/, '00003-00000001'],
        ...KEEP_EXPORT_ITEMS,
        [/Fecha de pago/, ''],
        NO_OPTIONALS,
      ],
    },
  ],
  ['Cargar un archivo', { after: PDF_QUESTIONS, flow: fileFlow, steps: () => FILE_STEPS({}) }],
  ['Cargar un lote', { after: [], flow: fileFlow, steps: () => FILE_STEPS({}, { montoTotal: 2000 }) }],
];

describe.each(FLOWS)('asistente: %s', (name, { after, flow, steps }) => {
  const vouchers = name === 'Cargar un lote' ? 2 : 1;

  it('con pdf = siempre, los pide antes de "¿Emitimos?" una sola vez y el PDF sale con ellos', async () => {
    configure({ pdf: 'siempre' });

    const script = [...steps(), EMIT_WITH_PDF, ...after];
    const run = await runAssistant(flow, { steps: script });

    expect(issuer.events).toEqual([...ALL_FIELDS, '¿Emitimos?']);
    expectFinished(run, script);
    expect(run.requests).toHaveLength(vouchers);
    expect(savedIssuer()).toEqual(COMPLETE);
    expect(drawn.map(({ emisor }) => emisor)).toEqual(
      Array.from({ length: vouchers }, () => expect.objectContaining(DRAWN_ISSUER) as unknown),
    );
  });

  it('si el PDF se elige en "¿Emitimos?", los pide ahí, antes de emitir', async () => {
    const script = [...steps(), EMIT_WITH_PDF, ...after];
    const run = await runAssistant(flow, { steps: script });

    expect(issuer.events).toEqual(['¿Emitimos?', ...ALL_FIELDS]);
    expectFinished(run, script);
    expect(run.requests).toHaveLength(vouchers);
    expect(savedIssuer()).toEqual(COMPLETE);
    expect(drawn).toHaveLength(vouchers);
  });

  it('con los tres datos obligatorios cargados, el PDF sale sin pedir nada', async () => {
    configure({ emisor: COMPLETE, pdf: 'siempre' });

    const script = [...steps(), EMIT_WITH_PDF, ...after];
    const run = await runAssistant(flow, { steps: script });

    expectFinished(run, script);
    expect(issuer.events).toEqual(['¿Emitimos?']);
    expect(drawn).toHaveLength(vouchers);
  });
});

describe('asistente', () => {
  it.each([
    ['Factura C', FC_STEPS],
    ['Factura E', FE_STEPS],
  ] as const)('%s: Esc después de elegir el PDF vuelve a "¿Emitimos?" sin emitir ni guardar', async (_name, steps) => {
    issuer.queue = ['omitir'];

    const script = [...steps, EMIT_WITH_PDF, EMIT];
    const run = await runAssistant(invoiceFlow, { steps: script });

    expectFinished(run, script);
    expect(issuer.events).toEqual(['¿Emitimos?', 'razonSocial', '¿Emitimos?']);
    expect(issuer.escapes).toEqual(['volver']);
    expect(offersPdf()).toEqual([true, true]);
    expect(run.requests).toHaveLength(1);
    expect(drawn).toEqual([]);
    expect(savedIssuer() ?? {}).toEqual({});
  });

  it.each([
    ['Factura C', FC_STEPS],
    ['Factura E', FE_STEPS],
  ] as const)('%s: Ctrl+C mientras pregunta corta sin emitir ni guardar nada', async (_name, steps) => {
    issuer.answer = 'ctrl-c';

    const run = await runAssistant(invoiceFlow, { steps: [...steps, EMIT_WITH_PDF] });

    expect(issuer.events).toEqual(['¿Emitimos?', 'razonSocial']);
    expect(run.error).toMatchObject({ name: 'ExitPromptError' });
    expect(run.requests).toEqual([]);
    expect(savedIssuer() ?? {}).toEqual({});
  });

  it('tras un Esc, volver atrás y llegar otra vez a "¿Emitimos?" no los vuelve a pedir; la emisión siguiente, sí', async () => {
    configure({ pdf: 'siempre' });
    issuer.answer = 'omitir';
    const session = createInteractiveSession({});
    const script: Steps = [...FC_STEPS, [/Emitimos/, BACK], NO_OPTIONALS, EMIT];
    const twice = async () => {
      await runInvoiceFlow(session);
      await runInvoiceFlow(session);
    };
    const run = await runAssistant(twice, { steps: [...script, ...script] });

    expectFinished(run, [...script, ...script]);
    expect(issuer.events).toEqual([
      'razonSocial',
      '¿Emitimos?',
      '¿Emitimos?',
      'razonSocial (ya emitido)',
      '¿Emitimos? (ya emitido)',
      '¿Emitimos? (ya emitido)',
    ]);
    expect(run.requests).toHaveLength(2);
    expect(drawn).toEqual([]);
  });

  it('el segundo comprobante de la misma sesión ya no los pide', async () => {
    const session = createInteractiveSession({});
    const script = [...FC_STEPS, EMIT_WITH_PDF, ...PDF_QUESTIONS];
    const twice = async () => {
      await runInvoiceFlow(session);
      await runInvoiceFlow(session);
    };
    const run = await runAssistant(twice, { steps: [...script, ...script] });

    expect(issuer.events).toEqual(['¿Emitimos?', ...ALL_FIELDS, '¿Emitimos? (ya emitido)']);
    expectFinished(run, [...script, ...script]);
    expect(drawn).toHaveLength(2);
  });
});

describe('Esc después de elegir "emitir y generar el PDF"', () => {
  it.each([
    ['Factura C', FC_ARGS],
    ['Factura E', FE_ARGS],
  ])('%s: vuelve a "¿Emitimos?" y, si se elige otra vez, los vuelve a pedir', async (_name, args) => {
    issuer.queue = ['omitir'];

    const run = await runCommand(args, { steps: [EMIT_WITH_PDF, EMIT_WITH_PDF] });

    expectFinished(run, [EMIT_WITH_PDF, EMIT_WITH_PDF]);
    expect(issuer.events).toEqual(['¿Emitimos?', 'razonSocial', '¿Emitimos?', ...ALL_FIELDS]);
    expect(run.requests).toHaveLength(1);
    expect(drawn).toHaveLength(1);
  });

  it('un lote del comando: tampoco emite en el acto', async () => {
    issuer.answer = 'omitir';

    const run = await runCommand(['fc', '--cargar', writeVouchers({}, {})], { steps: [EMIT_WITH_PDF, EMIT] });

    expectFinished(run, [EMIT_WITH_PDF, EMIT]);
    expect(issuer.events).toEqual(['¿Emitimos?', 'razonSocial', '¿Emitimos?']);
    expect(run.requests).toHaveLength(2);
    expect(drawn).toEqual([]);
  });

  it('un lote del asistente: igual', async () => {
    issuer.answer = 'omitir';

    const script = [...FILE_STEPS({}, {}), EMIT_WITH_PDF, EMIT];
    const run = await runAssistant(fileFlow, { steps: script });

    expectFinished(run, script);
    expect(issuer.events).toEqual(['¿Emitimos?', 'razonSocial', '¿Emitimos?']);
    expect(run.requests).toHaveLength(2);
  });

  it('Esc después de contestar alguno no guarda ninguno', async () => {
    issuer.queue = ['completar', 'omitir'];

    const run = await runCommand([...FC_ARGS, '--exportar-pdf'], { steps: [EMIT] });

    expectFinished(run, [EMIT]);
    expect(issuer.events).toEqual(['razonSocial', 'domicilio', '¿Emitimos?']);
    expect(savedIssuer() ?? {}).toEqual({});
  });
});

describe('Esc antes de "¿Emitimos?"', () => {
  it('con pdf = siempre no vuelve a ofrecer el PDF, y el resultado dice cómo generarlo', async () => {
    configure({ pdf: 'siempre' });
    issuer.answer = 'omitir';

    const run = await runCommand(FC_ARGS, { steps: [EMIT] });

    expectFinished(run, [EMIT]);
    expect(offersPdf()).toEqual([false]);
    expect(shown(run)).toContain('arcli pdf generar fc 42');
  });

  it('en un lote tampoco ofrece un PDF que ya no puede salir', async () => {
    issuer.answer = 'omitir';

    const run = await runCommand(['fc', '--cargar', writeVouchers({ pdf: true }, {})], { steps: [EMIT] });

    expectFinished(run, [EMIT]);
    expect(offersPdf()).toEqual([false]);
    expect(run.requests).toHaveLength(2);
    expect(drawn).toEqual([]);
  });

  it('se recuerda por emisión: con otro archivo los vuelve a pedir', async () => {
    configure({ pdf: 'siempre' });
    issuer.answer = 'omitir';

    const other = join(profile.configDirectory, 'otro.json');

    writeFileSync(other, JSON.stringify({ ...LOTE_ITEM, montoTotal: 2000 }), 'utf8');

    const script: Steps = [...FILE_STEPS({}), [/Emitimos/, BACK], [/archivo/i, other], EMIT];
    const run = await runAssistant(fileFlow, { steps: script });

    expectFinished(run, script);
    expect(issuer.events).toEqual(['razonSocial', '¿Emitimos?', 'razonSocial', '¿Emitimos?']);
  });
});

describe('avisos y textos', () => {
  it('un lote con --json lo dice en cada comprobante que lleva PDF, y en los demás no', async () => {
    const path = writeVouchers({ pdf: true }, { pdf: false }, { pdf: true });
    const batch = (await runJson(['fc', '--cargar', path])) as unknown[];

    expect(batch.map((item) => noticesOf(item).some((text) => WARNING.test(text)))).toEqual([true, false, true]);
  });

  it.each(['--emitir', '--previsualizar'])('en una terminal, %s avisa en el panel y no pregunta', async (flag) => {
    const run = await runCommand([...FC_ARGS, '--exportar-pdf', flag], { steps: [] });

    expectFinished(run, []);
    expect(issuer.events).toEqual([]);
    expect(shown(run)).toMatch(/AVISOS .*Sin ellos el PDF no se genera/);
    expect(shown(run)).not.toContain('se emite igual');
  });

  it('lo guardado dice dónde se cambia: en la terminal, el comando', async () => {
    const run = await runCommand([...FC_ARGS, '--exportar-pdf'], { steps: [EMIT] });

    expect(shown(run)).toContain('Quedan guardados para los próximos');
    expect(shown(run)).toContain('Se cambian con arcli config establecer');
  });

  it('en el asistente, en Configuración', async () => {
    const script = [...FC_STEPS, EMIT_WITH_PDF, ...PDF_QUESTIONS];
    const run = await runAssistant(() => withOutputGuard(async () => void (await invoiceFlow())), { steps: script });

    expectFinished(run, script);
    expect(shown(run)).toContain('Se cambian en Configuración');
  });
});

describe('una FCE', () => {
  const FCEC_ARGS = [
    ...['fcec', '-m', '5000000', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'],
    ...['--cbu', '0110599520000012345678'],
  ];

  it('los pide antes de "¿Emitimos?" y el PDF sale con ellos', async () => {
    const run = await runCommand([...FCEC_ARGS, '--exportar-pdf'], { steps: [EMIT] });

    expectFinished(run, [EMIT]);
    expect(issuer.events).toEqual([...ALL_FIELDS, '¿Emitimos?']);
    expect(drawn.map(({ emisor }) => emisor)).toEqual([expect.objectContaining(DRAWN_ISSUER)]);
  });
});

describe('que pedirlos no frene nada', () => {
  it('si no se pudieron guardar, no se vuelven a pedir en la misma corrida', async () => {
    configure({ pdf: 'siempre' });
    vi.spyOn(ConfigService.prototype, 'changeValues').mockImplementation(() => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    });

    const session = createInteractiveSession({});
    const script = [...FC_STEPS, EMIT_WITH_PDF, ...PDF_QUESTIONS];
    const twice = async () => {
      await runInvoiceFlow(session);
      await runInvoiceFlow(session);
    };
    const run = await runAssistant(twice, { steps: [...script, ...script] });

    expectFinished(run, [...script, ...script]);
    expect(issuer.events).toEqual([...ALL_FIELDS, '¿Emitimos?', '¿Emitimos? (ya emitido)']);
    expect(drawn.map(({ emisor }) => emisor)).toEqual([
      expect.objectContaining(DRAWN_ISSUER),
      expect.objectContaining(DRAWN_ISSUER),
    ]);
  });

  it('si no se puede releer la config, sigue con la que tenía y emite', async () => {
    const session = createInteractiveSession({});

    vi.spyOn(ConfigService.prototype, 'getConfig').mockImplementation(() => {
      throw new Error('config rota');
    });

    const script = [...FC_STEPS, EMIT_WITH_PDF, ...PDF_QUESTIONS];
    const run = await runAssistant(() => runInvoiceFlow(session), { steps: script });

    expectFinished(run, script);
    expect(issuer.events).toEqual(['¿Emitimos?', ...ALL_FIELDS]);
    expect(run.requests).toHaveLength(1);
  });
});

describe('lo completado después de emitir queda con el comprobante', () => {
  const savedRecords = async () => {
    const store = openSqliteVoucherRecordStore({
      clock: systemClock,
      cuit: String(PROFILE_CUIT),
      dataDirectory: profile.configDirectory,
      environment: 'testing',
      version: '0.0.0-test',
    });
    const { records } = await store.readPeriod('1900-01-01', '2999-12-31');

    return records.map((record) => record.extras?.['arcli.emisor']);
  };
  const SAVED = expect.objectContaining({ razonSocial: COMPLETE.razonSocial }) as unknown;

  it.each<[string, () => readonly string[], RegExp, string, number]>([
    ['Factura C', () => FC_ARGS, /Generamos el PDF/, 'Sí, generar el PDF', 1],
    ['Factura E', () => FE_ARGS, /Generamos el PDF/, 'Sí, generar el PDF', 1],
    ['un lote', () => ['fc', '--cargar', writeVouchers({}, {})], /Generamos los PDFs/, 'Sí, generar los PDFs', 2],
  ])(
    '%s con --emitir y pdf = preguntar: se piden, salen en el PDF y quedan',
    async (_n, args, question, yes, count) => {
      configure({ pdf: 'preguntar' });

      const run = await runCommand([...args(), '--emitir'], { steps: [[question, yes]] });

      expectFinished(run, [[question, yes]]);
      expect(issuer.events).toEqual(ALL_FIELDS.map((field) => `${field} (ya emitido)`));
      expect(drawn).toHaveLength(count);
      expect(savedIssuer()).toEqual(COMPLETE);
      // El ARCA falso repite el CAE en un lote: lo guardado puede ser una sola fila.
      const records = await savedRecords();

      expect(records.length).toBeGreaterThan(0);
      expect(records).toEqual(records.map(() => SAVED));
    },
  );
});

describe('pdf generar', () => {
  const GENERATE = ['pdf', 'generar', 'fa', '41'];

  beforeEach(() => {
    answerAssociated({ DocNro: CLIENT_CUIT, DocTipo: 80, ImpIVA: 21_000, ImpNeto: 100_000, ImpTotal: 121_000 });
  });

  it('en una terminal, los pide, los guarda y genera el PDF', async () => {
    const run = await runCommand(GENERATE, { steps: [] });

    expect(issuer.events).toEqual(ALL_FIELDS);
    expectFinished(run, []);
    expect(savedIssuer()).toEqual(COMPLETE);
    expect(drawn.map(({ emisor }) => emisor)).toEqual([expect.objectContaining(DRAWN_ISSUER)]);
  });

  it('en una terminal, con los datos cargados no pide nada', async () => {
    configure({ emisor: COMPLETE });

    expectFinished(await runCommand(GENERATE, { steps: [] }), []);
    expect(issuer.events).toEqual([]);
    expect(drawn).toHaveLength(1);
  });

  it.each([
    ['Esc', 'omitir', { code: 'PDF_ISSUER_INCOMPLETE' }],
    ['Ctrl+C', 'ctrl-c', { name: 'ExitPromptError' }],
  ] as const)('%s no genera ni guarda nada', async (_name, answer, error) => {
    issuer.answer = answer;

    const run = await runCommand(GENERATE, { steps: [] });

    expect(issuer.events).toEqual(['razonSocial']);
    expect(run.error).toMatchObject(error);
    expect(drawn).toEqual([]);
    expect(savedIssuer() ?? {}).toEqual({});
  });

  it.each<[string, readonly string[], () => void]>([
    ['con --json', ['--json'], () => undefined],
    ['sin terminal', [], withoutTerminal],
  ])('%s no pregunta: PDF_ISSUER_INCOMPLETE, como hoy', async (_name, flags, prepare) => {
    prepare();

    const run = await runCommand([...GENERATE, ...flags], { steps: [] });

    expect(issuer.events).toEqual([]);
    expect(serializeCliError(run.error)).toMatchObject({ codigo: 'PDF_ISSUER_INCOMPLETE' });
    expect(drawn).toEqual([]);
  });
});
