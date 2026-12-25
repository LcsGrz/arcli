import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { ArcaDeadlineError } from '../../../lib/errors/deadline-error';
import { EXPORT_VOUCHER_KIND } from '../../../modules/catalog/export-kinds';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { BACK } from '../../../modules/interactive/wizard';
import { exportAnswer } from '../../../testing/arca-answers';
import { readPendingRows } from '../../../testing/pending-database';
import { stripAnsi } from '../../../ui';
import { resetEmittedInThisRun } from '../../emitted-vouchers';
import { ReportedError } from '../../reported-error';
import { runExportFlow } from '../export.flow';
import { runExportNoteFlow } from '../export-note.flow';
import { runExportRepeatFlow } from '../export-repeat.flow';
import type { InteractiveSession } from '../session';

import {
  createBillingSession,
  createExportGateway,
  EXPORT_GOODS_INVOICE,
  EXPORT_SERVICES_INVOICE,
  ISSUER_CUIT,
  NOW,
} from './screens.fixtures';
import { createScript, editing, KEEP, type ScriptedAnswer, singleExportItem } from './script';

/**
 * Cuántas veces consulta el asistente cada cosa de WSFEX en un comprobante E (ARQ8-6): preguntar, vista previa, volver,
 * corregir, otra vista previa y emitir.
 */

let script = createScript([]);
let calls: Array<keyof ExportGateway> = [];
/** Las consultas que fallan la próxima vez. */
let failures = new Map<keyof ExportGateway, Error>();
/** Las consultas que fallan siempre: ARCA sigue sin contestar. */
let stuck = new Map<keyof ExportGateway, Error>();
/** Las consultas que fallan las próximas veces, una por error. */
let queued = new Map<keyof ExportGateway, Error[]>();
/** Las facturas E que devuelve WSFEX; por defecto, la de servicios 3-7. */
let invoices: readonly ExportIssuedVoucher[] | undefined;
let output = '';
/** Cuántas llamadas iban en cada "¿Emitimos?". */
let callsAtPreview: number[] = [];

const choose = (...args: Parameters<typeof script.chooseStep>) => {
  if (/Emitimos/.test(args[0])) {
    callsAtPreview.push(calls.length);
  }

  return script.chooseStep(...args);
};

// El WSFEX de abajo de todo: los tests no saben dónde se arma lo que recuerda las tablas.
vi.mock('../../../services/arca/arca-export.gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/arca/arca-export.gateway')>();

  return {
    ArcaExportGateway: class {
      // El de la fábrica trae autenticador; `exportAnswer` usa el verdadero, sin él.
      public constructor(...args: ConstructorParameters<typeof actual.ArcaExportGateway>) {
        return (args[1] ? gateway() : new actual.ArcaExportGateway(...args)) as never;
      }
    },
  };
});

vi.mock('../prompts', () => ({
  askText: async () => '',
  BACK_CHOICE: { name: '← Volver', value: BACK },
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof script.chooseFromFilterList>) =>
    script.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOne: (...args: Parameters<typeof script.chooseStep>) => choose(args[0], args[1]),
  chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => choose(...args),
  chooseStepWhileLoading: async (
    _message: string,
    _choices: unknown,
    _value: unknown,
    _size: number,
    loading: unknown,
  ) => ({
    loaded: await loading,
  }),
  confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
    choose(message, [
      { name: yesLabel, value: true },
      { name: noLabel, value: false },
    ]),
  editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
  isPromptCancellation: () => false,
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {},
}));

/** El WSFEX de los golden, que además emite, y anota cada llamada. */
function gateway(): ExportGateway {
  const answers: ExportGateway = {
    ...createExportGateway({ invoices }),
    authorize: async (payload) =>
      exportAnswer({
        FEXAuthorizeResult: {
          FEXErr: { ErrCode: 0, ErrMsg: '' },
          FEXEvents: { EventCode: 0, EventMsg: '' },
          FEXResultAuth: {
            Cae: '75123456789012',
            Cbte_nro: payload.Cbte_nro,
            Cbte_tipo: payload.Cbte_Tipo,
            Cuit: 20111111112,
            Fch_cbte: payload.Fecha_cbte,
            Fch_venc_Cae: '20261130',
            Id: payload.Id,
            Motivos_Obs: '',
            Punto_vta: payload.Punto_vta,
            Reproceso: 'N',
            Resultado: 'A',
          },
        },
      }),
  };

  return Object.fromEntries(
    Object.entries(answers).map(([name, call]) => [
      name,
      async (...args: readonly unknown[]) => {
        const method = name as keyof ExportGateway;
        const error = failures.get(method) ?? queued.get(method)?.shift() ?? stuck.get(method);

        calls.push(method);

        if (error) {
          failures.delete(method);
          throw error;
        }

        return (call as (...values: readonly unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as ExportGateway;
}

const TABLES = [
  'getActivities',
  'getCurrencies',
  'getDestinationCountries',
  'getDestinationCountryCuits',
  'getIncoterms',
  'getLanguages',
  'getUnits',
] as const satisfies ReadonlyArray<keyof ExportGateway>;

const times = (method: keyof ExportGateway, list = calls) => list.filter((name) => name === method).length;

/** Cuántas veces se consultó cada tabla. */
function tableReads(list = calls): Record<string, number> {
  return Object.fromEntries(TABLES.map((method) => [method, times(method, list)]));
}

/** Cada tabla, esas veces; las de `except`, las que digan. */
function eachTable(count: number, except: Partial<Record<(typeof TABLES)[number], number>> = {}) {
  return { ...Object.fromEntries(TABLES.map((method) => [method, count])), ...except };
}

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const EMIT = [/Emitimos/, 'Sí, emitir ahora'] as const;
const LANGUAGE = (language: string): Steps => [
  [/Agregamos/, ['Idioma']],
  [/Idioma del comprobante/, language],
];
/** Esc en "¿Emitimos?", otro idioma y, después de la segunda vista previa, emitir. */
const CORRECT_AND_EMIT: Steps = [[/Emitimos/, BACK], ...LANGUAGE('Inglés'), EMIT];

/** Una factura de bienes que pregunta con las siete tablas, hasta la primera vista previa. */
const GOODS: Steps = [
  [/cliente del exterior/, 'ACME LLC'],
  [/Domicilio/, '123 Main St'],
  [/País de destino/, 'ESTADOS UNIDOS'],
  [/ID impositivo/, '12-3456789'],
  [/Qué exportás/, 'Bienes'],
  [/Moneda del comprobante/, 'Dólares'],
  [/Cómo te pagan/, 'En dólares'],
  ...singleExportItem('1.500', 'Vino'),
  [/Incoterm/, 'FOB'],
  [/Permisos de embarque/, ''],
  [/Forma de pago/, ''],
  [/Actividad de WSFEX/, '620100'],
  ...LANGUAGE('Español'),
];
const DO_NOT_SAVE = [/Guardamos la actividad/, 'No'] as const;
const DO_NOT_LEAVE = [/Lo dejamos pendiente/, 'No'] as const;
/** Los ítems copiados tal cual. */
const KEEP_ITEMS: Steps = [
  [/^Ítems de .*: modificá o eliminá ítems/, editing({})],
  [/Importe total/, 'Confirmar'],
];

const NOTE: Steps = [
  [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
  [/^Punto de venta:/, '3'],
  [/^Número:/, '7'],
  [/En qué moneda va la nota/, 'En USD'],
  [/^Ítems de .*: modificá o eliminá ítems/, editing({ edit: ['Según detalle'] })],
  [/Descripción del ítem 1/, KEEP],
  [/Cantidad/, KEEP],
  [/Unidad/, 'unidades'],
  [/^(?:Importe|Precio unitario) en USD/, '500'],
  [/Importe total/, 'Confirmar'],
  ...LANGUAGE('Español'),
];

const REPEAT: Steps = [
  [/Cuál repetimos/, '00003-00000007'],
  [/^Ítems de .*: modificá o eliminá ítems/, editing({})],
  [/Importe total/, 'Confirmar'],
  [/Cómo te pagan/, 'En dólares'],
  [/Fecha de pago/, '30/11/2026'],
  ...LANGUAGE('Español'),
];

async function run(steps: Steps, flow: (session: InteractiveSession) => Promise<unknown>): Promise<void> {
  script = createScript(steps);
  // Nombres ficticios: solo dicen que WSFEX usa el certificado de facturación. No se lee ningún archivo. Sin la pregunta
  // de guardar el cliente después de emitir (CLIENTES-1 PR 5): estos tests cuentan las lecturas de las tablas.
  await flow(
    createBillingSession({
      asistente: { ofrecerGuardarCliente: false },
      cert: { testing: 'cert.pem' },
      key: { testing: 'key.pem' },
    }),
  );
  expect(script.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);
}

const creditNote = (session: InteractiveSession) => runExportNoteFlow(session, 'credito', EXPORT_VOUCHER_KIND);
const debitNote = (session: InteractiveSession) => runExportNoteFlow(session, 'debito', EXPORT_VOUCHER_KIND);
const repeat = (session: InteractiveSession) => runExportRepeatFlow(session, 3);

const FLOWS: ReadonlyArray<
  readonly [string, Steps, (session: InteractiveSession) => Promise<unknown>, ReturnType<typeof eachTable>]
> = [
  ['factura', [...GOODS, ...CORRECT_AND_EMIT, DO_NOT_SAVE], runExportFlow, eachTable(1)],
  // Servicios: sin incoterm.
  ['nota de crédito', [...NOTE, ...CORRECT_AND_EMIT], creditNote, eachTable(1, { getIncoterms: 0 })],
  ['nota de débito', [...NOTE, ...CORRECT_AND_EMIT], debitNote, eachTable(1, { getIncoterms: 0 })],
  ['"Repetir"', [...REPEAT, ...CORRECT_AND_EMIT], repeat, eachTable(1, { getIncoterms: 0 })],
];

beforeEach(() => {
  calls = [];
  callsAtPreview = [];
  failures = new Map();
  stuck = new Map();
  queued = new Map();
  invoices = undefined;
  output = '';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += stripAnsi(String(chunk));

    return true;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetEmittedInThisRun();
});

describe.each(FLOWS)('%s E: preguntar, vista previa, corregir y emitir', (_name, steps, flow, reads) => {
  it('consulta cada tabla una sola vez', async () => {
    await run(steps, flow);

    expect(tableReads()).toEqual(reads);
  });

  it('los números y la cotización, en cada vista previa; emite una vez, sin volver a consultar', async () => {
    await run(steps, flow);

    const [first, second] = callsAtPreview;
    const corrected = calls.slice(first, second);

    expect(callsAtPreview).toHaveLength(2);
    expect(times('getLastRequestId', calls.slice(0, first))).toBe(1);
    expect([times('getLastRequestId', corrected), times('getLastVoucherNumber', corrected)]).toEqual([1, 1]);
    // La nota toma la cotización de su asociado.
    expect(times('getQuotations', corrected)).toBe(flow === creditNote || flow === debitNote ? 0 : 1);
    expect(calls.slice(second)).toEqual(['authorize']);
  });
});

const tableError = () => new AppError('ARCA devolvió un error', { code: 'ARCA_EXPORT_ERROR' });
const timeout = () => new ArcaDeadlineError('ARCA', 30_000);
/** La elección de la vista previa con tablas que no contestaron a tiempo. */
const STILL_UNREAD = /de WSFEX no contest(?:ó|aron) a tiempo\. ¿Qué hacemos\?/;
const CONTINUE = [STILL_UNREAD, 'Seguir igual'] as const;
const RETRY = [STILL_UNREAD, 'Volver a consultar'] as const;
/** Sin la pregunta del idioma: lo consulta recién la vista previa. */
const TWO_PREVIEWS: Steps = [
  ...GOODS.slice(0, -2),
  [/Agregamos/, []],
  [/Emitimos/, BACK],
  [/Agregamos/, []],
  EMIT,
  DO_NOT_SAVE,
];

describe('entre comprobantes y con errores', () => {
  it('el comprobante siguiente vuelve a consultar cada tabla, una vez', async () => {
    await run([...GOODS, EMIT, DO_NOT_SAVE], runExportFlow);
    await run([...GOODS, ...CORRECT_AND_EMIT, DO_NOT_SAVE], runExportFlow);

    expect(tableReads()).toEqual(eachTable(2));
  });

  it('una tabla que falló se consulta de nuevo y las demás no', async () => {
    failures.set('getLanguages', tableError());
    await run(TWO_PREVIEWS, runExportFlow);

    expect(output.match(/No se pudo consultar la tabla de idiomas/g)).toHaveLength(1);
    expect(tableReads()).toEqual(eachTable(1, { getLanguages: 2 }));
  });

  it('una tabla que falló en la primera vista previa se lee en la segunda', async () => {
    failures.set('getLanguages', tableError());
    await run(TWO_PREVIEWS, runExportFlow);

    expect(output.match(/tabla de idiomas/g)).toHaveLength(1);
    expect(output).toContain('Español');
  });

  it('las monedas que fallaron al preguntar se consultan de nuevo en la vista previa', async () => {
    failures.set('getCurrencies', tableError());
    await run([...GOODS, EMIT, DO_NOT_SAVE], runExportFlow);

    expect(times('getCurrencies')).toBe(2);
    // Al preguntar, el aviso de que se escribe el código; la vista previa, que la leyó, no avisa.
    expect(output).toContain('No se pudo consultar la tabla de monedas de WSFEX: escribí el código.');
    expect(output).not.toMatch(/tabla de monedas de WSFEX \(/);
  });

  it('una tabla que no contestó a tiempo al preguntar no se vuelve a esperar en la vista previa', async () => {
    failures.set('getActivities', timeout());
    await run(
      [...GOODS, CONTINUE, [/Emitimos/, BACK], ...LANGUAGE('Inglés'), CONTINUE, EMIT, DO_NOT_SAVE],
      runExportFlow,
    );

    expect(tableReads()).toEqual(eachTable(1));
    // Las dos vistas previas avisan con el mismo motivo, sin volver a consultar.
    expect(output.match(/tabla de actividades de WSFEX \(ARCA no contestó en 30/g)).toHaveLength(2);
  });

  it('el comprobante siguiente vuelve a consultar la tabla que no contestó a tiempo', async () => {
    failures.set('getActivities', timeout());
    await run([...GOODS, CONTINUE, EMIT, DO_NOT_SAVE], runExportFlow);
    await run([...GOODS, EMIT, DO_NOT_SAVE], runExportFlow);

    expect(tableReads()).toEqual(eachTable(2));
    // Solo la vista previa del primero avisa: el segundo la leyó. Al preguntar, el primero avisa que se escribe.
    expect(output.match(/tabla de actividades de WSFEX \(/g)).toHaveLength(1);
    expect(output.match(/tabla de actividades de WSFEX: escribí el código/g)).toHaveLength(1);
  });
});

describe('tablas que no contestaron a tiempo, en la vista previa', () => {
  /** Las monedas y las actividades vencen al preguntar: la vista previa las recibe de la memoria. */
  const twoTimeouts = () => {
    failures.set('getCurrencies', timeout());
    failures.set('getActivities', timeout());
  };

  it('dos plazos guardados no cortan: avisa y pregunta si seguir o volver a consultar', async () => {
    twoTimeouts();
    await run([...GOODS, CONTINUE, EMIT, DO_NOT_SAVE], runExportFlow);

    expect(script.asked.filter((message) => STILL_UNREAD.test(message))).toEqual([
      'Las tablas de monedas y actividades de WSFEX no contestaron a tiempo. ¿Qué hacemos?',
    ]);
    // Los dos botones con su ícono: ✓ sigue y ↻ vuelve a consultar.
    const [, buttons] = script.chooseStep.mock.calls.find(([message]) => STILL_UNREAD.test(message)) ?? [];
    expect((buttons ?? []).map((choice) => stripAnsi((choice as { name: string }).name))).toEqual([
      '✓ Seguir igual',
      '↻ Volver a consultar',
    ]);
    expect(output).toMatch(/tabla de monedas de WSFEX \(ARCA no contestó/);
    expect(output).toMatch(/tabla de actividades de WSFEX \(ARCA no contestó/);
    expect(tableReads()).toEqual(eachTable(1));
  });

  it('"Seguir igual" llega a "¿Emitimos?" y emite con lo escrito, sin volver a consultar', async () => {
    twoTimeouts();
    await run([...GOODS, CONTINUE, EMIT, DO_NOT_SAVE], runExportFlow);

    expect(calls.at(-1)).toBe('authorize');
    expect(tableReads()).toEqual(eachTable(1));
  });

  it('"Volver a consultar", con ARCA ya andando, consulta otra vez y la vista previa sale sin aviso', async () => {
    twoTimeouts();
    await run([...GOODS, RETRY, EMIT, DO_NOT_SAVE], runExportFlow);

    expect(tableReads()).toEqual(eachTable(1, { getActivities: 2, getCurrencies: 2 }));
    // El aviso, solo en la primera vista previa; la segunda ya no pregunta.
    expect(output.match(/tabla de monedas de WSFEX \(/g)).toHaveLength(1);
    expect(output.match(/tabla de actividades de WSFEX \(/g)).toHaveLength(1);
    expect(script.asked.filter((message) => STILL_UNREAD.test(message))).toHaveLength(1);
    expect(calls.at(-1)).toBe('authorize');
  });

  it('Esc en la elección vuelve a la última pregunta, como "¿Emitimos?"', async () => {
    failures.set('getActivities', timeout());
    await run([...GOODS, [STILL_UNREAD, BACK], ...LANGUAGE('Inglés'), CONTINUE, EMIT, DO_NOT_SAVE], runExportFlow);

    expect(script.asked.filter((message) => STILL_UNREAD.test(message))).toEqual([
      'La tabla de actividades de WSFEX no contestó a tiempo. ¿Qué hacemos?',
      'La tabla de actividades de WSFEX no contestó a tiempo. ¿Qué hacemos?',
    ]);
    expect(calls.at(-1)).toBe('authorize');
  });

  it('una tabla que falla rápido no pregunta: avisa y sigue a "¿Emitimos?", como antes', async () => {
    failures.set('getLanguages', tableError());
    await run(TWO_PREVIEWS, runExportFlow);

    expect(script.asked.some((message) => STILL_UNREAD.test(message))).toBe(false);
  });
});

describe('una pregunta que se vuelve a responder después de la vista previa', () => {
  it('vuelve a consultar su tabla, aunque haya vencido en la vista previa', async () => {
    failures.set('getLanguages', timeout());
    await run(
      [
        ...GOODS.slice(0, -2),
        [/Agregamos/, []],
        CONTINUE,
        [/Emitimos/, BACK],
        ...LANGUAGE('Inglés'),
        EMIT,
        DO_NOT_SAVE,
      ],
      runExportFlow,
    );

    // La pregunta del idioma la pidió otra vez y ARCA contestó: la segunda vista previa ya no pregunta.
    expect(times('getLanguages')).toBe(2);
    expect(script.asked.filter((message) => STILL_UNREAD.test(message))).toHaveLength(1);
    expect(calls.at(-1)).toBe('authorize');
  });
});

describe('volver a consultar con ARCA que sigue sin contestar', () => {
  it('dos plazos vencidos de ahora no cortan: vuelve la elección y "Seguir igual" emite', async () => {
    stuck.set('getCurrencies', timeout());
    stuck.set('getActivities', timeout());
    await run([...GOODS, RETRY, CONTINUE, EMIT, DO_NOT_SAVE], runExportFlow);

    expect(script.asked.filter((message) => STILL_UNREAD.test(message))).toHaveLength(2);
    expect(tableReads()).toEqual(eachTable(1, { getActivities: 2, getCurrencies: 2 }));
    expect(calls.at(-1)).toBe('authorize');
  });

  it('dos errores de red de verdad en la vista previa siguen cortando, con el primero', async () => {
    // Rápidos: las preguntas los toleran y no se guardan, así que la vista previa vuelve a pedir las dos tablas.
    const first = new Error('socket hang up');

    stuck.set('getCurrencies', first);
    stuck.set('getActivities', new Error('connect ECONNREFUSED 127.0.0.1:443'));
    script = createScript([...GOODS, DO_NOT_LEAVE]);

    await expect(
      runExportFlow(
        createBillingSession({
          asistente: { ofrecerGuardarCliente: false },
          cert: { testing: 'cert.pem' },
          key: { testing: 'key.pem' },
        }),
      ),
    ).rejects.toMatchObject({ cause: first, name: 'ReportedError' });
    expect(script.remaining()).toBe(0);
    expect(script.asked.some((message) => STILL_UNREAD.test(message))).toBe(false);
    expect(calls).not.toContain('authorize');
  });
});

/** Sin la pregunta del idioma: lo pide recién la vista previa. */
const withoutLanguage = (steps: Steps): Steps => [...steps.slice(0, -2), [/Agregamos/, []]];

describe.each([
  ['nota de crédito', withoutLanguage(NOTE), creditNote],
  ['"Repetir"', withoutLanguage(REPEAT), repeat],
])('%s E con un plazo vencido de ahora en la vista previa', (_name, steps, flow) => {
  it('"Seguir igual": la elección aparece una vez y emite', async () => {
    failures.set('getLanguages', timeout());
    await run([...steps, CONTINUE, EMIT], flow);

    expect(script.asked.filter((message) => STILL_UNREAD.test(message))).toHaveLength(1);
    expect(times('getLanguages')).toBe(1);
    expect(calls.at(-1)).toBe('authorize');
  });

  it('"Volver a consultar": la elección aparece una vez, la tabla se vuelve a pedir y emite', async () => {
    failures.set('getLanguages', timeout());
    await run([...steps, RETRY, EMIT], flow);

    expect(script.asked.filter((message) => STILL_UNREAD.test(message))).toHaveLength(1);
    expect(times('getLanguages')).toBe(2);
    expect(calls.at(-1)).toBe('authorize');
  });
});

describe('monedas con un error que no se tolera', () => {
  it.each([
    ['de token', new AppError('ValidacionDeToken: el token no es válido', { code: 'ARCA_EXPORT_ERROR' })],
    ['desconocido (un 503)', new Error('Request failed with status code 503')],
  ])('uno %s corta al preguntar la moneda, sin llegar a la vista previa', async (_name, error) => {
    failures.set('getCurrencies', error);
    script = createScript(
      GOODS.slice(
        0,
        GOODS.findIndex(([question]) => question.test('Moneda del comprobante')),
      ),
    );

    await expect(
      runExportFlow(
        createBillingSession({
          asistente: { ofrecerGuardarCliente: false },
          cert: { testing: 'cert.pem' },
          key: { testing: 'key.pem' },
        }),
      ),
    ).rejects.toBe(error);
    expect(script.asked.some((message) => /Moneda del comprobante|Cómo te pagan/.test(message))).toBe(false);
    expect(calls).not.toContain('getLastRequestId');
  });
});

/**
 * Cambia la respuesta de la pregunta de `pattern` (la primera que la nombra igual) por `answer` y, con `question`, la
 * pregunta que se espera.
 */
function answering(steps: Steps, pattern: RegExp, answer: ScriptedAnswer, question?: RegExp): Steps {
  const index = steps.findIndex(([asked]) => asked.source === pattern.source);

  if (index < 0) {
    throw new Error(`el guion no tiene ${pattern}`);
  }

  return steps.map((step, position) => (position === index ? [question ?? step[0], answer] : step));
}

const TYPED_LANGUAGE = 'Idioma del comprobante (ARCA no devolvió la lista), por ejemplo 1:';
const TYPED_INCOTERM = 'Incoterm (ARCA no devolvió la lista), por ejemplo FOB:';
const TYPED_UNIT = 'Unidad (ARCA no devolvió la lista), por ejemplo 7:';
const TOKEN_ERROR = () => new AppError('ValidacionDeToken: el token no es válido', { code: 'ARCA_EXPORT_ERROR' });

describe('idioma, incoterm y unidad con un error de su tabla al preguntar', () => {
  it.each([
    ['un plazo vencido', timeout, [CONTINUE]],
    ['un error de WSFEX', tableError, []],
  ] as const)('el idioma, con %s, deja escribir el código y emite', async (_name, error, choice) => {
    failures.set('getLanguages', error());
    await run([...answering(GOODS, /Idioma del comprobante/, '2'), ...choice, EMIT, DO_NOT_SAVE], runExportFlow);

    expect(script.asked).toContain(TYPED_LANGUAGE);
    expect(calls.at(-1)).toBe('authorize');
  });

  it('el incoterm, con un error de WSFEX, deja escribir el código y emite', async () => {
    failures.set('getIncoterms', tableError());
    await run([...answering(GOODS, /Incoterm/, 'fob'), EMIT, DO_NOT_SAVE], runExportFlow);

    expect(script.asked).toContain(TYPED_INCOTERM);
    // La vista previa la vuelve a pedir: sin `--incoterms-desc`, la descripción sale de la tabla.
    expect(times('getIncoterms')).toBe(2);
    expect(calls.at(-1)).toBe('authorize');
  });

  it('la unidad, con un error de WSFEX, deja escribir el código y emite', async () => {
    failures.set('getUnits', tableError());
    await run([...answering(GOODS, /^Unidad:/, '1', /^Unidad \(ARCA no devolvió/), EMIT, DO_NOT_SAVE], runExportFlow);

    expect(script.asked).toContain(TYPED_UNIT);
    expect(calls.at(-1)).toBe('authorize');
    // Con la tabla de nuevo en la vista previa, la unidad tiene su nombre.
    expect(output).toContain('kilogramos');
  });

  it.each([
    ['getLanguages', GOODS.slice(0, -1)],
    ['getIncoterms', GOODS.slice(0, 13)],
    ['getUnits', GOODS.slice(0, 7)],
  ] as const)('un error de token en %s sigue cortando al preguntar', async (method, steps) => {
    const error = TOKEN_ERROR();

    failures.set(method, error);
    script = createScript(steps);

    await expect(
      runExportFlow(
        createBillingSession({
          asistente: { ofrecerGuardarCliente: false },
          cert: { testing: 'cert.pem' },
          key: { testing: 'key.pem' },
        }),
      ),
    ).rejects.toBe(error);
    expect(script.remaining()).toBe(0);
    expect(calls).not.toContain('getLastRequestId');
  });

  it.each([
    ['nota de crédito', creditNote, NOTE],
    ['nota de débito', debitNote, NOTE],
    ['"Repetir"', repeat, REPEAT],
  ] as const)('%s E: el idioma y la unidad dejan escribir el código', async (_name, flow, steps) => {
    failures.set('getLanguages', tableError());
    failures.set('getUnits', tableError());
    const typed = answering(steps, /Idioma del comprobante/, '2');

    // "Repetir" arranca en el editor con los ítems copiados: no pregunta la unidad.
    await run([...(flow === repeat ? typed : answering(typed, /Unidad/, '7')), EMIT], flow);

    expect(script.asked).toContain(TYPED_LANGUAGE);
    expect(script.asked.includes(TYPED_UNIT)).toBe(flow !== repeat);
    expect(calls.at(-1)).toBe('authorize');
  });
});

/** La elección de la vista previa con una tabla obligatoria que no se pudo leer. */
const BLOCKED = /^Sin la tabla de .* de WSFEX no se puede armar el comprobante\. ¿Qué hacemos\?$/;

describe('una tabla obligatoria que no se pudo leer en la vista previa', () => {
  /** El incoterm escrito sin la tabla: la vista previa la necesita para la descripción. */
  const TYPED_FOB = answering(GOODS, /Incoterm/, 'FOB');

  it('un plazo vencido ofrece "Volver a consultar", que la pide de nuevo y emite', async () => {
    failures.set('getIncoterms', timeout());
    await run([...TYPED_FOB, [BLOCKED, 'Volver a consultar'], EMIT, DO_NOT_SAVE], runExportFlow);

    expect(script.asked.filter((message) => BLOCKED.test(message))).toEqual([
      'Sin la tabla de incoterms de WSFEX no se puede armar el comprobante. ¿Qué hacemos?',
    ]);
    expect(output).toMatch(/No se pudo consultar la tabla de incoterms de WSFEX \(ARCA no contestó en 30/);
    expect(times('getIncoterms')).toBe(2);
    expect(calls.at(-1)).toBe('authorize');
  });

  it('si sigue sin contestar, vuelve a preguntar; "Volver" va a la última pregunta', async () => {
    queued.set('getIncoterms', [timeout(), timeout()]);
    await run(
      [
        ...TYPED_FOB,
        [BLOCKED, 'Volver a consultar'],
        [BLOCKED, BACK],
        DO_NOT_LEAVE,
        ...LANGUAGE('Inglés'),
        [BLOCKED, 'Volver a consultar'],
        EMIT,
        DO_NOT_SAVE,
      ],
      runExportFlow,
    );

    expect(script.asked.filter((message) => BLOCKED.test(message))).toHaveLength(3);
    expect(times('getIncoterms')).toBe(3);
    expect(calls.at(-1)).toBe('authorize');
  });

  it('"Volver" y "Sí" lo deja pendiente y vuelve al menú, sin emitir', async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), 'arcli-tablas-'));

    vi.stubEnv('ARCLI_CONFIG_DIR', dataDirectory);

    try {
      failures.set('getIncoterms', timeout());
      script = createScript([...TYPED_FOB, [BLOCKED, BACK], [/Lo dejamos pendiente/, 'Sí, dejarlo pendiente']]);
      await expect(
        runExportFlow(
          createBillingSession({
            asistente: { ofrecerGuardarCliente: false },
            cert: { testing: 'cert.pem' },
            key: { testing: 'key.pem' },
          }),
        ),
      ).rejects.toBeInstanceOf(ReportedError);

      expect(script.remaining()).toBe(0);
      expect(calls).not.toContain('authorize');
      expect(readPendingRows({ cuit: String(ISSUER_CUIT), dataDirectory })).toMatchObject([
        { atajo: 'fe', entrada: { incoterm: 'FOB', receptorNombre: 'ACME LLC' }, estado: 'sin-enviar' },
      ]);
    } finally {
      vi.unstubAllEnvs();
      rmSync(dataDirectory, { force: true, recursive: true });
    }
  });

  it('un error de WSFEX también ofrece volver a consultar', async () => {
    // Al preguntar y en la vista previa; la tercera vez contesta.
    queued.set('getIncoterms', [tableError(), tableError()]);
    await run([...TYPED_FOB, [BLOCKED, 'Volver a consultar'], EMIT, DO_NOT_SAVE], runExportFlow);

    expect(times('getIncoterms')).toBe(3);
    expect(calls.at(-1)).toBe('authorize');
  });

  it('dos errores de red de verdad siguen cortando con el primero, sin ofrecer volver a consultar', async () => {
    // Las unidades no son obligatorias (la unidad va por código) y se leen antes que los incoterms, que sí lo son: el
    // segundo error de red es el de la tabla obligatoria, y corta con el primero.
    const first = new Error('socket hang up');

    stuck.set('getUnits', first);
    stuck.set('getIncoterms', new Error('connect ECONNREFUSED 127.0.0.1:443'));
    const typed = answering(answering(GOODS, /^Unidad:/, '1', /^Unidad \(ARCA no devolvió/), /Incoterm/, 'FOB');

    script = createScript([...typed, DO_NOT_LEAVE]);

    await expect(
      runExportFlow(
        createBillingSession({
          asistente: { ofrecerGuardarCliente: false },
          cert: { testing: 'cert.pem' },
          key: { testing: 'key.pem' },
        }),
      ),
    ).rejects.toMatchObject({ cause: first, name: 'ReportedError' });
    expect(script.remaining()).toBe(0);
    // Al preguntar y en la vista previa: la vista previa llegó a la tabla obligatoria.
    expect([times('getUnits'), times('getIncoterms')]).toEqual([2, 2]);
    expect(script.asked.some((message) => BLOCKED.test(message))).toBe(false);
    expect(calls).not.toContain('authorize');
  });

  it('"Volver" avisa que no se emitió nada y vuelve a la última pregunta', async () => {
    failures.set('getIncoterms', timeout());
    await run(
      [
        ...TYPED_FOB,
        [BLOCKED, BACK],
        DO_NOT_LEAVE,
        ...LANGUAGE('Inglés'),
        [BLOCKED, 'Volver a consultar'],
        EMIT,
        DO_NOT_SAVE,
      ],
      runExportFlow,
    );

    expect(output).toMatch(/No se emitió nada\. Volvemos a la última pregunta/);
    expect(calls.at(-1)).toBe('authorize');
  });
});

/** Una factura E de bienes cuya descripción del incoterm es el código: no se copia, y sale de la tabla. */
const GOODS_INVOICE = { ...EXPORT_GOODS_INVOICE, incotermDescription: 'FOB' };

describe.each([
  ['nota de crédito', creditNote],
  ['nota de débito', debitNote],
  ['"Repetir"', repeat],
] as const)('%s E con una tabla obligatoria que vence en la vista previa', (_name, flow) => {
  const steps = (): Steps =>
    flow === repeat
      ? [
          [/Cuál repetimos/, '00003-00000008'],
          ...KEEP_ITEMS,
          [/Cómo te pagan/, 'En dólares'],
          [/Permisos de embarque/, ''],
          [/Actividad de WSFEX/, '620100'],
          ...LANGUAGE('Español'),
        ]
      : [
          [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
          [/^Punto de venta:/, '3'],
          [/^Número:/, '8'],
          [/En qué moneda va la nota/, 'En USD'],
          [/Cotización de USD/, '1174,60'],
          ...KEEP_ITEMS,
          [/Permisos de embarque/, ''],
          ...LANGUAGE('Español'),
        ];

  it('los incoterms ofrecen "Volver a consultar" y emite', async () => {
    // La nota hereda la descripción del asociado: sin ella, sale de la tabla. "Repetir" no copia la que es el código.
    invoices = [EXPORT_SERVICES_INVOICE, flow === repeat ? GOODS_INVOICE : EXPORT_GOODS_INVOICE];
    failures.set('getIncoterms', timeout());
    await run([...steps(), [BLOCKED, 'Volver a consultar'], EMIT, ...(flow === repeat ? [DO_NOT_SAVE] : [])], flow);

    expect(script.asked.filter((message) => BLOCKED.test(message))).toEqual([
      'Sin la tabla de incoterms de WSFEX no se puede armar el comprobante. ¿Qué hacemos?',
    ]);
    expect(times('getIncoterms')).toBe(2);
    expect(calls.at(-1)).toBe('authorize');
  });
});

describe.each([
  ['nota de crédito', creditNote],
  ['nota de débito', debitNote],
] as const)('%s E con la tabla de países que vence en la vista previa', (_name, flow) => {
  it('ofrece "Volver a consultar" y emite', async () => {
    failures.set('getDestinationCountries', timeout());
    await run([...NOTE, [BLOCKED, 'Volver a consultar'], EMIT], flow);

    expect(script.asked.filter((message) => BLOCKED.test(message))).toEqual([
      'Sin la tabla de países de WSFEX no se puede armar el comprobante. ¿Qué hacemos?',
    ]);
    expect(times('getDestinationCountries')).toBe(2);
    expect(calls.at(-1)).toBe('authorize');
  });
});
