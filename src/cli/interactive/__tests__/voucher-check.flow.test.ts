import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { findRuleFailure } from '../../../lib/rules/rules';
import { getVoucherKindByShortcut } from '../../../modules/billing/voucher-kind-map';
import { validateCuit } from '../../../modules/interactive/validators';
import { BACK } from '../../../modules/interactive/wizard';
import {
  resolveVoucherCheckRequest,
  VOUCHER_CHECK_RECEIVER_RULES,
  type VoucherCheckAnswer,
  type VoucherCheckInput,
  type VoucherCheckRequest,
} from '../../../modules/voucher-check/voucher-check';
import { formatVoucherCheckAsText } from '../../../modules/voucher-check/voucher-check.presenter';
import { AUTHORIZE_SERVICE_SUGGESTION, notAuthorizedTitle } from '../../../services/arca/not-authorized';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import type { FilterListRow } from '../prompts';
import { runQueriesMenu } from '../queries.flow';
import type { InteractiveSession } from '../session';

import { createScript, onlyChoices, rejecting, type ScriptedAnswer } from './script';

/*
 * "Constatar un comprobante recibido" en Consultas (SDK-10, PR 2): lo mismo que `arcli constatar`, preguntado. Con el
 * arnés de `queries.flow.test.ts`: el guion de preguntas y WSCDC falso. El pedido que llega a WSCDC se compara con el
 * que arma `resolveVoucherCheckRequest` con los flags equivalentes, y los rechazos, con el texto del módulo: el
 * asistente no tiene reglas propias.
 */

let script = createScript([]);

/** WSCDC falso: el asistente lo arma como `arcli constatar`, con `ArcaClientFactory`. */
const checkVoucherAtArca = vi.fn<(request: VoucherCheckRequest) => Promise<VoucherCheckAnswer>>();

vi.mock('../../../services/arca/arca-client.factory', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../services/arca/arca-client.factory')>();

  return {
    ...original,
    ArcaClientFactory: class extends original.ArcaClientFactory {
      public override createVoucherCheckGateway() {
        return { check: checkVoucherAtArca } as never;
      }
    },
  };
});
vi.mock('../../../services/arca/wscdc/arca-voucher-check.gateway', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/arca/wscdc/arca-voucher-check.gateway')>()),
  ArcaVoucherCheckGateway: class {
    public check = checkVoucherAtArca;
  },
}));
// "(nuevo)" depende de la version: fija en la que aparece la consulta, para que no cambie con cada release.
vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));
vi.mock('../history.flow', () => ({ runHistoryFlow: vi.fn() }));
vi.mock('../invoice.flow', () => ({ runInvoiceFlow: vi.fn() }));
vi.mock('../monotributo.flow', () => ({ runMonotributoQuery: vi.fn() }));

/** Elige de una lista filtrable la primera fila que contiene la respuesta del guion, como si se la escribiera. */
function pickFromRows<T>(answer: ScriptedAnswer, rows: ReadonlyArray<FilterListRow<T>>): T | typeof BACK {
  if (answer === BACK) {
    return BACK;
  }

  const row = rows.find((item) => item.label.includes(String(answer)));

  if (!row) {
    throw new Error(`"${String(answer)}" no esta en la lista: ${rows.map((item) => item.label).join(' | ')}`);
  }

  return row.value;
}

vi.mock('../prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../prompts')>();

  return {
    BACK_CHOICE: original.BACK_CHOICE,
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    browseFilterList: async () => undefined,
    chooseFromFilterList: async <T>(message: string, rows: ReadonlyArray<FilterListRow<T>>) =>
      pickFromRows(await script.askTextStep(message), rows),
    chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
    chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
      script.chooseStep(message, [
        { name: yesLabel, value: true },
        { name: noLabel, value: false },
      ]),
    FILTER_LIST_EXTRA_LINES: original.FILTER_LIST_EXTRA_LINES,
    fitPageSize: (count: number) => Math.max(12, count),
    isPromptCancellation: original.isPromptCancellation,
  };
});

function createSession(): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: {
      config: { cert: {}, entornoPorDefecto: 'testing', key: {}, output: {} },
      context: { cuit: 20333333334 },
      cuit: 20333333334,
      environment: 'testing',
      pointOfSale: 3,
    } as unknown as CliArcaRuntime,
    service: {} as never,
  };
}

let output = '';
let errors = '';

/** 17/11/2026 al mediodía de Buenos Aires. Las fechas de estos tests son completas: no dependen del día. */
const CHECK_NOW = new Date('2026-11-17T15:00:00Z');
/** Quien emitió el comprobante recibido (CUIT de prueba). */
const ISSUER = '30709965812';
/** El receptor del comprobante (CUIT de prueba). */
const RECEIVER = '20111111112';
const CAE = '76463926585341';

const CHECK_ENTRY = 'Constatar un comprobante recibido';
const QR_QUESTION = /^¿Tenés la URL del QR\?/;

/** La Factura A recibida, como la piden los flags: `fa 3-1234 --emisor … -f 10/11/2026 -m 12100 --cae … --cuit …`. */
const FA_INPUT: VoucherCheckInput = {
  amount: 12100,
  cae: CAE,
  cuit: RECEIVER,
  date: '10/11/2026',
  issuer: ISSUER,
  kind: 'fa',
  voucher: '3-1234',
};

/** La misma, como Factura B y sin receptor. */
const FB_INPUT: VoucherCheckInput = { ...FA_INPUT, cuit: undefined, kind: 'fb' };

const expectedRequest = (input: VoucherCheckInput) => resolveVoucherCheckRequest(input, CHECK_NOW);

/** El texto con que el módulo rechaza esa entrada: el mismo que tiene que dar la pregunta. */
function moduleRejection(input: VoucherCheckInput): string {
  try {
    expectedRequest(input);
  } catch (error) {
    return (error as Error).message;
  }

  throw new Error(`El módulo no rechaza ${JSON.stringify(input)}`);
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Un error que contiene ese texto y no nombra flags (sin "--"). */
const withoutFlags = (text: string) => new RegExp(`^(?![\\s\\S]*--)[\\s\\S]*${escapeRegExp(text)}`);

/** El error de `validateCuit`, el de las otras preguntas de CUIT del asistente. */
const cuitRejection = (value: string) => new RegExp(escapeRegExp(String(validateCuit(value))));

/** El nombre del comprobante en la lista de tipos: el de ARCLI. */
const kindName = (shortcut: string) => getVoucherKindByShortcut(shortcut)?.displayName ?? shortcut;

/** El QR como lo arma `@arcasdk/pdf`, con la Factura A de `FA_INPUT` (como en `voucher-check.test.ts`). */
function arcaQr(json: Record<string, unknown> = {}, base = 'https://www.arca.gob.ar/fe/qr/?p='): string {
  const content = {
    ver: 1,
    fecha: '2026-11-10',
    cuit: Number(ISSUER),
    ptoVta: 3,
    tipoCmp: 1,
    nroCmp: 1234,
    importe: 12100,
    moneda: 'PES',
    ctz: 1,
    tipoDocRec: 80,
    nroDocRec: Number(RECEIVER),
    tipoCodAut: 'E',
    codAut: Number(CAE),
    ...json,
  };

  return `${base}${Buffer.from(JSON.stringify(content)).toString('base64')}`;
}

const CHECKED: VoucherCheckAnswer = {
  errors: [],
  events: [],
  observations: [],
  processedAt: '20261117120000',
  result: 'A',
};

const NOT_CHECKED: VoucherCheckAnswer = {
  errors: [],
  events: [],
  observations: [{ code: 100, message: 'No existe en ARCA un comprobante con esos datos.' }],
  processedAt: '20261117120000',
  result: 'R',
};

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

interface DataAnswers {
  readonly amount?: ScriptedAnswer;
  readonly cae?: ScriptedAnswer;
  readonly date?: ScriptedAnswer;
  readonly issuer?: ScriptedAnswer;
  /** Las preguntas del tipo: la lista y, con "Otro, por código", el código. Sin definir, la Factura A. */
  readonly kind?: Steps;
  /** Las preguntas del receptor, que dependen del comprobante. */
  readonly receiver: Steps;
  readonly voucher?: ScriptedAnswer;
}

const kindSteps = (shortcut: string): Steps => [[/tipo de comprobante/i, kindName(shortcut)]];

/** Entrar a la consulta y cargar los datos, en el orden del diseño, y volver al final del submenú. */
function dataScript(answers: DataAnswers): Steps {
  return [
    [/consultar/, CHECK_ENTRY],
    [QR_QUESTION, 'Cargar los datos'],
    [/CUIT del emisor/, answers.issuer ?? ISSUER],
    ...(answers.kind ?? kindSteps('fa')),
    [/punto de venta/i, answers.voucher ?? '3-1234'],
    [/fecha/i, answers.date ?? '10/11/2026'],
    [/importe/i, answers.amount ?? '12100'],
    [/CAE/, answers.cae ?? CAE],
    ...answers.receiver,
    [/consultar/, BACK],
  ];
}

const CUIT_RECEIVER: Steps = [[/CUIT del receptor/, RECEIVER]];
const NO_RECEIVER: Steps = [[/receptor/i, 'Sin receptor']];

/** Lo que se ve al preguntar el receptor: las preguntas, las opciones de sus listas y lo escrito en pantalla. */
function receiverQuestionTexts(): string {
  const listed = script.chooseStep.mock.calls
    .filter(([message]) => /receptor/i.test(stripAnsi(message)))
    .flatMap(([message, choices]) => [
      message,
      ...onlyChoices(choices).flatMap((choice) => [
        choice.name,
        choice.description ?? '',
        typeof choice.disabled === 'string' ? choice.disabled : '',
      ]),
    ]);

  return stripAnsi([...listed, ...script.asked, output].join('\n'));
}

describe('Consultas: constatar un comprobante recibido', () => {
  beforeEach(() => {
    output = '';
    errors = '';
    checkVoucherAtArca.mockReset();
    checkVoucherAtArca.mockResolvedValue(CHECKED);
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      errors += String(chunk);

      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Tests primero (SDK-10): pasa a it() al implementarlo.
  it.fails('Consultas la ofrece después de "Datos de un CUIT", marcada como nueva y con su descripción', async () => {
    script = createScript([[/consultar/, BACK]]);

    await runQueriesMenu(createSession());

    const choices = onlyChoices(script.chooseStep.mock.calls[0]?.[1] ?? []).map((choice) => ({
      description: choice.description,
      name: stripAnsi(choice.name),
    }));
    const names = choices.map(({ name }) => name);

    expect(choices).toContainEqual({
      description: 'Si un comprobante que te dieron existe en ARCA y sus datos coinciden',
      name: `${CHECK_ENTRY} (nuevo)`,
    });
    expect(names.indexOf(`${CHECK_ENTRY} (nuevo)`)).toBe(
      names.findIndex((name) => name.startsWith('Datos de un CUIT')) + 1,
    );
    expect(names.indexOf('Mis comprobantes')).toBeLessThan(names.indexOf(`${CHECK_ENTRY} (nuevo)`));
    expect(script.remaining()).toBe(0);
  });

  describe('con la URL del QR', () => {
    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('constata lo que trae el QR, muestra la ficha de `arcli constatar` y vuelve a Consultas', async () => {
      const qr = arcaQr();

      script = createScript([
        [/consultar/, CHECK_ENTRY],
        [QR_QUESTION, 'Pegar la URL del QR'],
        [/URL/, qr],
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      const request = expectedRequest({ qr });

      expect(script.remaining()).toBe(0);
      expect(checkVoucherAtArca).toHaveBeenCalledTimes(1);
      expect(checkVoucherAtArca).toHaveBeenCalledWith(request);
      expect(stripAnsi(output)).toContain(
        stripAnsi(formatVoucherCheckAsText({ answer: CHECKED, environment: 'testing', request })),
      );
      expect(errors).toBe('');
    });

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails(
      'una URL que no es de ARCA y un QR de una A sin receptor se rechazan en la pregunta, sin flags',
      async () => {
        const foreign = arcaQr({}, 'https://example.com/fe/qr/?p=');
        const withoutReceiver = arcaQr({ nroDocRec: 0, tipoDocRec: 99 });

        script = createScript([
          [/consultar/, CHECK_ENTRY],
          [QR_QUESTION, 'Pegar la URL del QR'],
          [
            /URL/,
            rejecting(
              arcaQr(),
              [foreign, withoutFlags(moduleRejection({ qr: foreign }))],
              [withoutReceiver, withoutFlags(moduleRejection({ qr: withoutReceiver }))],
            ),
          ],
          [/consultar/, BACK],
        ]);

        await runQueriesMenu(createSession());

        expect(script.remaining()).toBe(0);
        expect(checkVoucherAtArca).toHaveBeenCalledTimes(1);
        expect(checkVoucherAtArca).toHaveBeenCalledWith(expectedRequest({ qr: arcaQr() }));
      },
    );

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('Esc en la URL vuelve a "¿Tenés la URL del QR?", y ahí vuelve a Consultas sin llamar a ARCA', async () => {
      script = createScript([
        [/consultar/, CHECK_ENTRY],
        [QR_QUESTION, 'Pegar la URL del QR'],
        [/URL/, BACK],
        [QR_QUESTION, BACK],
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      expect(script.remaining()).toBe(0);
      expect(checkVoucherAtArca).not.toHaveBeenCalled();
    });
  });

  describe('con los datos', () => {
    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('la FA con su receptor da el mismo pedido que `arcli constatar fa 3-1234 …`', async () => {
      // El CUIT del emisor con guiones, como se copia del comprobante: a ARCA va con los dígitos.
      script = createScript(dataScript({ issuer: '30-70996581-2', receiver: CUIT_RECEIVER }));

      await runQueriesMenu(createSession());

      const request = expectedRequest(FA_INPUT);

      expect(script.remaining()).toBe(0);
      expect(checkVoucherAtArca).toHaveBeenCalledTimes(1);
      expect(checkVoucherAtArca).toHaveBeenCalledWith(request);
      expect(stripAnsi(output)).toContain(
        stripAnsi(formatVoucherCheckAsText({ answer: CHECKED, environment: 'testing', request })),
      );
    });

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('"Otro, por código" con 51 constata la A con leyenda; un código fuera de rango se rechaza', async () => {
      script = createScript(
        dataScript({
          kind: [
            [/tipo de comprobante/i, 'Otro, por código'],
            [
              /código/i,
              rejecting(
                '51',
                ['1000', withoutFlags('El tipo de comprobante "1000" no es válido.')],
                ['0', withoutFlags('El tipo de comprobante "0" no es válido.')],
              ),
            ],
          ],
          // La A con leyenda pide el CUIT del receptor, como la A.
          receiver: CUIT_RECEIVER,
        }),
      );

      await runQueriesMenu(createSession());

      expect(script.remaining()).toBe(0);
      expect(checkVoucherAtArca).toHaveBeenCalledWith(expectedRequest({ ...FA_INPUT, kind: '51' }));
    });

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails.each([
      ['la FA', 'fa'],
      ['la FCE B', 'fceb'],
    ])('en %s el receptor es un CUIT: no se puede dejar vacío ni poner un DNI', async (_name, shortcut) => {
      script = createScript(
        dataScript({
          kind: kindSteps(shortcut),
          receiver: [
            [
              /CUIT del receptor/,
              rejecting(RECEIVER, ['', cuitRejection('')], ['11111111', cuitRejection('11111111')]),
            ],
          ],
        }),
      );

      await runQueriesMenu(createSession());

      expect(script.remaining()).toBe(0);
      expect(checkVoucherAtArca).toHaveBeenCalledWith(expectedRequest({ ...FA_INPUT, kind: shortcut }));
      // No se ofrece otro documento ni "Sin receptor".
      expect(receiverQuestionTexts()).not.toMatch(/Sin receptor|CUIL|DNI/);
    });

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('una FB por $ 5.000 se constata sin receptor', async () => {
      script = createScript(dataScript({ amount: '5000', kind: kindSteps('fb'), receiver: NO_RECEIVER }));

      await runQueriesMenu(createSession());

      expect(script.remaining()).toBe(0);
      expect(checkVoucherAtArca).toHaveBeenCalledWith(expectedRequest({ ...FB_INPUT, amount: 5000 }));
    });

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('el importe puede ser 0', async () => {
      script = createScript(dataScript({ amount: '0', kind: kindSteps('fb'), receiver: NO_RECEIVER }));

      await runQueriesMenu(createSession());

      expect(script.remaining()).toBe(0);
      expect(checkVoucherAtArca).toHaveBeenCalledWith(expectedRequest({ ...FB_INPUT, amount: 0 }));
    });

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('una FB por $ 20.000.000 pide el documento con el texto de la regla del tope', async () => {
      const rule = findRuleFailure(
        VOUCHER_CHECK_RECEIVER_RULES,
        { receiver: null, totalInPesos: 20_000_000, voucherType: 6 },
        undefined,
      )?.failure.question;

      script = createScript(
        dataScript({
          amount: '20000000',
          kind: kindSteps('fb'),
          receiver: [
            [/receptor/i, 'DNI'],
            [/DNI/, '11111111'],
          ],
        }),
      );

      await runQueriesMenu(createSession());

      const receiverChoices = script.chooseStep.mock.calls
        .filter(([message]) => /receptor/i.test(stripAnsi(message)))
        .flatMap(([, choices]) => onlyChoices(choices));

      expect(script.remaining()).toBe(0);
      expect(rule).toBe('La factura B de más de $ 10.000.000 se constata con el documento del receptor.');
      expect(receiverQuestionTexts()).toContain(rule);
      // "Sin receptor" no se puede elegir: o no está, o está deshabilitada.
      expect(receiverChoices.filter((choice) => /Sin receptor/.test(choice.name) && !choice.disabled)).toEqual([]);
      expect(checkVoucherAtArca).toHaveBeenCalledWith(
        expectedRequest({ ...FB_INPUT, amount: 20_000_000, dni: '11111111' }),
      );
    });

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('cada dato mal escrito se rechaza en su pregunta, con el texto del módulo', async () => {
      script = createScript(
        dataScript({
          amount: rejecting('12100', ['10000000000000', withoutFlags(moduleRejection({ ...FB_INPUT, amount: 1e13 }))]),
          cae: rejecting(CAE, ['7646392658534', withoutFlags(moduleRejection({ ...FB_INPUT, cae: '7646392658534' }))]),
          date: rejecting('10/11/2026', [
            '31/12/2012',
            withoutFlags(moduleRejection({ ...FB_INPUT, date: '31/12/2012' })),
          ]),
          issuer: rejecting(ISSUER, ['20111111113', cuitRejection('20111111113')]),
          kind: kindSteps('fb'),
          receiver: [
            [/receptor/i, 'DNI'],
            [/DNI/, rejecting('11111111', ['123', withoutFlags(moduleRejection({ ...FB_INPUT, dni: '123' }))])],
          ],
          voucher: rejecting(
            '3-1234',
            ['x3-1234', withoutFlags(moduleRejection({ ...FB_INPUT, voucher: 'x3-1234' }))],
            ['0-1', withoutFlags(moduleRejection({ ...FB_INPUT, voucher: '0-1' }))],
          ),
        }),
      );

      await runQueriesMenu(createSession());

      expect(script.remaining()).toBe(0);
      expect(checkVoucherAtArca).toHaveBeenCalledWith(expectedRequest({ ...FB_INPUT, dni: '11111111' }));
    });

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('Esc en el CAE vuelve al importe con lo escrito', async () => {
      script = createScript([
        [/consultar/, CHECK_ENTRY],
        [QR_QUESTION, 'Cargar los datos'],
        [/CUIT del emisor/, ISSUER],
        ...kindSteps('fa'),
        [/punto de venta/i, '3-1234'],
        [/fecha/i, '10/11/2026'],
        [/importe/i, '12100'],
        [/CAE/, BACK],
        [/importe/i, '12100'],
        [/CAE/, CAE],
        ...CUIT_RECEIVER,
        [/consultar/, BACK],
      ]);

      await runQueriesMenu(createSession());

      const amountCalls = script.askTextStep.mock.calls.filter(([message]) => /importe/i.test(message));

      expect(script.remaining()).toBe(0);
      expect(amountCalls).toHaveLength(2);
      expect(amountCalls[1]?.[1]?.previousAnswer).toMatch(/^12\.?100$/);
      expect(checkVoucherAtArca).toHaveBeenCalledTimes(1);
    });
  });

  describe('lo que contesta ARCA', () => {
    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('un no constatado (100) es la ficha de no constatado, sin error, y vuelve a Consultas', async () => {
      checkVoucherAtArca.mockResolvedValueOnce(NOT_CHECKED);
      script = createScript(dataScript({ receiver: CUIT_RECEIVER }));

      await runQueriesMenu(createSession());

      const request = expectedRequest(FA_INPUT);

      expect(script.remaining()).toBe(0);
      expect(stripAnsi(output)).toContain(
        stripAnsi(formatVoucherCheckAsText({ answer: NOT_CHECKED, environment: 'testing', request })),
      );
      expect(stripAnsi(output)).toContain('NO CONSTATADO');
      expect(errors).toBe('');
    });

    // Tests primero (SDK-10): pasa a it() al implementarlo.
    it.fails('sin `wscdc` autorizado (600) muestra el error y sigue en Consultas', async () => {
      checkVoucherAtArca.mockRejectedValueOnce(
        new AppError(notAuthorizedTitle('wscdc', 'constatación de comprobantes'), {
          code: 'WSCDC_SERVICE_NOT_AUTHORIZED',
          suggestion: AUTHORIZE_SERVICE_SUGGESTION,
        }),
      );
      script = createScript(dataScript({ receiver: CUIT_RECEIVER }));

      await runQueriesMenu(createSession());

      expect(script.remaining()).toBe(0);
      expect(stripAnsi(errors)).toContain('El certificado no está autorizado para el servicio wscdc');
      expect(stripAnsi(output)).not.toContain('CONSTATADO');
    });
  });
});
