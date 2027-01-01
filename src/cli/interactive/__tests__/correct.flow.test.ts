import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BillingGateway } from '../../../modules/billing/billing.types.internal';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { createSalesPointsCache } from '../../../modules/interactive/sales-points';
import { BACK } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { billingAnswer, exportAnswer } from '../../../testing/arca-answers';
import { fakeExportGateway } from '../../../testing/arca-gateways';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { resetEmittedInThisRun } from '../../emitted-vouchers';
import { runHistoryFlow } from '../history.flow';

import {
  arcaHistory,
  createLocalFirstSession,
  issuedInvoice,
  localData,
  storedInvoice,
  textsOf,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, editing, KEEP, type ScriptedAnswer } from './script';

/*
 * "Corregirla", desde el comprobante que se está viendo en Mis comprobantes.
 */

const ACTION = /¿Qué hacemos con este comprobante/;
const PROBLEM = /¿Qué salió mal/;
const EXPECTED = /¿Cuánto tendría que haber sido/;
const NEW_INVOICE = /¿Hacemos ahora la factura nueva/;
const EMIT = /Emitimos/;
const OPTIONALS = /Agregamos algún opcional/;

let script = createScript([]);

vi.mock('../prompts', async () => {
  const { BACK: back } = await vi.importActual<typeof import('../../../modules/interactive/wizard')>(
    '../../../modules/interactive/wizard',
  );

  return {
    askText: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    chooseFromFilterList: (...args: Parameters<typeof script.chooseFromFilterList>) =>
      script.chooseFromFilterList(...args),
    chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
    chooseOne: async (
      message: string,
      choices: Parameters<typeof script.chooseStep>[1],
      _default: unknown,
      options?: { readonly back?: { readonly label: string; readonly value: string } },
    ) => {
      const answer = await script.chooseStep(
        message,
        options?.back ? [...choices, { name: options.back.label, value: options.back.value }] : choices,
      );

      return answer === back ? options?.back?.value : answer;
    },
    chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
    chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
      script.chooseStepWhileLoading(...args),
    confirm: (message: string, yes: string, no = 'Cancelar') =>
      script.chooseStep(message, [
        { name: yes, value: true },
        { name: no, value: false },
      ]),
    editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
    eraseLastAnswer: () => undefined,
    fitPageSize: () => 12,
    isPromptCancellation: () => false,
  };
});
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

/** La venta igual que ya salió: desde que `after` dice, la emisión la encuentra una vez. */
const repeatedSale = vi.hoisted(() => ({ after: undefined as (() => boolean) | undefined }));

vi.mock('../../../modules/pending/repeated-sale', async (original) => {
  const actual = await original<typeof import('../../../modules/pending/repeated-sale')>();

  return {
    ...actual,
    createRepeatedSaleGuard: (...args: Parameters<typeof actual.createRepeatedSaleGuard>) => {
      const guard = actual.createRepeatedSaleGuard(...args);

      return {
        ...guard,
        check: async (...sales: Parameters<typeof guard.check>) => {
          if (!repeatedSale.after?.()) {
            return guard.check(...sales);
          }

          repeatedSale.after = undefined;
          const pending = { contexto: { receptorNombre: 'Juan' }, id: 'aaaaaaaa', numero: 16, puntoVenta: 3, tipo: 11 };

          return [{ cae: '76000000000088', index: 1, numero: 16, pending } as never];
        },
      };
    },
  };
});

const EXPORT_INVOICE: ExportIssuedVoucher = {
  activities: [620100],
  arcaType: 19,
  cae: '76443017205075',
  clientAddress: '123 Main St',
  clientCountryCuit: 55000002126,
  clientName: 'ACME LLC',
  currencyCode: 'DOL',
  date: '20261030',
  destinationCountry: 212,
  exchangeRate: 1174.5,
  exportType: 2,
  items: [{ description: 'Consultoría', discount: 0, quantity: 1, total: 1500, unit: 7, unitPrice: 1500 }],
  language: 1,
  number: 1,
  paymentTerms: 'Transferencia',
  pointOfSale: 4,
  result: 'A',
  total: 1500,
};

const exportArca = fakeExportGateway({
  authorize: vi.fn(async (payload) =>
    exportAnswer({
      FEXAuthorizeResult: {
        FEXErr: { ErrCode: 0, ErrMsg: '' },
        FEXEvents: { EventCode: 0, EventMsg: '' },
        FEXResultAuth: {
          Cae: '76443017205099',
          Cbte_nro: payload.Cbte_nro,
          Cbte_tipo: payload.Cbte_Tipo,
          Cuit: 20111111112,
          Fch_cbte: payload.Fecha_cbte,
          Fch_venc_Cae: '20301130',
          Id: payload.Id,
          Motivos_Obs: '',
          Punto_vta: payload.Punto_vta,
          Reproceso: 'N',
          Resultado: 'A',
        },
      },
    }),
  ),
  getLastVoucherNumber: vi.fn(async () => 1),
  getQuotations: vi.fn(async () => [{ code: 'DOL', date: '20261231', name: 'Dólar', rate: 1200 }]),
  getVoucher: vi.fn(async () => EXPORT_INVOICE),
});

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return exportArca;
    }
  },
}));

const terminal = useTerminalCapture();

beforeEach(() => {
  resetEmittedInThisRun();
});

afterEach(() => {
  localData.store = undefined;
  repeatedSale.after = undefined;
  expect(script.remaining()).toBe(0);
});

const INVOICES = [1, 2, 3].map((number) => issuedInvoice(number));

const approved = (number: number) =>
  billingAnswer({
    cae: '76000000000099',
    caeFchVto: '20301130',
    response: { FeDetResp: { FECAEDetResponse: [{ CbteDesde: number, CbteHasta: number, Resultado: 'A' }] } },
  });

const emittingAll = () => vi.fn<BillingGateway['createVoucher']>(async () => approved(15));

interface ViewOptions {
  readonly createVoucher?: ReturnType<typeof emittingAll>;
  readonly vouchers?: readonly IssuedVoucher[];
  readonly kind?: string;
  readonly config?: Record<string, unknown>;
}

const LIST = /Qué (factura|recibo) [ABC] querés ver/;

/** Mira la Factura C 2 ($ 200) y contesta `steps`, desde la pregunta de qué hacer. */
async function view(
  steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>,
  { createVoucher = emittingAll(), vouchers = INVOICES, kind = 'Factura C', config }: ViewOptions = {},
) {
  const session = createLocalFirstSession('testing', arcaHistory(vouchers), { config });

  script = createScript([[/Qué comprobantes querés consultar/, kind], [LIST, '00003-00000002'], ...steps]);
  await runHistoryFlow({ ...session, billingGateway: { ...session.billingGateway, createVoucher } });

  return { createVoucher };
}

const offered = (question: RegExp) =>
  textsOf(script.chooseStep.mock.calls.find(([message]) => question.test(message))?.[1]).join(' · ');

const LEAVE = [
  [ACTION, 'Volver'],
  [LIST, BACK],
] as const;

const correct = (problem: string) =>
  [
    [ACTION, 'Corregirla'],
    [PROBLEM, problem],
  ] as const;

const emitNote = [
  [OPTIONALS, []],
  [EMIT, 'Sí, emitir'],
] as const;

/** La factura nueva con otro cliente: un DNI. */
const newClientInvoice = [
  [/A quién le facturás/, 'DNI'],
  [/DNI/, '30111222'],
  [/Condición frente al IVA/, KEEP],
  [/Mismo monto/, 'Sí'],
  [/Período del servicio/, 'Un solo día'],
  [OPTIONALS, []],
] as const;

const interrupted = () => Object.assign(new Error('Ctrl+C'), { name: 'ExitPromptError' });

/** Ctrl+C en la pregunta que coincide. */
function cancelAt(question: RegExp): void {
  const answer = script.chooseStep.getMockImplementation()!;

  script.chooseStep.mockImplementation((message, ...rest) =>
    question.test(message) ? Promise.reject(interrupted()) : answer(message, ...rest),
  );
}

describe('Corregirla: dónde sale', () => {
  it('en una factura, con las cinco opciones', async () => {
    await view([[ACTION, 'Corregirla'], [PROBLEM, BACK], ...LEAVE]);

    expect(offered(ACTION)).toMatch(/Generar el PDF.*Corregirla.*nota de crédito/s);
    expect(offered(PROBLEM)).toMatch(
      /Facturé de más.*Facturé de menos.*El cliente está mal.*El concepto o el detalle está mal.*No tenía que facturar/s,
    );
  });

  it('en un recibo no', async () => {
    await view([...LEAVE], { kind: 'Recibo C' });

    expect(offered(ACTION)).not.toContain('Corregirla');
  });
});

describe('Corregirla: la nota', () => {
  it('de más: nota de crédito por la diferencia con lo que tendría que haber sido, sin preguntar total o parcial', async () => {
    const { createVoucher } = await view([...correct('Facturé de más'), [EXPECTED, '150'], ...emitNote]);

    expect(terminal.text()).toContain('descuenta lo que facturaste de más');
    expect(terminal.text()).toMatch(/arcli ncc -m 50 .*--ac fc --apv 3 --ar 2 /);
    expect(createVoucher).toHaveBeenCalledTimes(1);
    expect(terminal.text()).not.toContain('factura nueva');
  });

  it('de más no acepta un total mayor o igual que el que salió', async () => {
    await view([
      ...correct('Facturé de más'),
      [EXPECTED, { answer: '199', rejected: [['200', /menor/]] }],
      [OPTIONALS, []],
      [EMIT, 'No, dejar sin emitir'],
    ]);

    expect(terminal.text()).toContain('arcli ncc -m 1 ');
  });

  it('de menos: nota de débito por la diferencia', async () => {
    await view([...correct('Facturé de menos'), [EXPECTED, '260'], ...emitNote]);

    expect(terminal.text()).toMatch(/arcli ndc -m 60 .*--ac fc --apv 3 --ar 2 /);
  });

  it('no tenía que facturar: nota de crédito por el total, sin preguntar el monto, y no ofrece factura nueva', async () => {
    await view([...correct('No tenía que facturar'), ...emitNote]);

    expect(terminal.text()).toMatch(/arcli ncc -m 200 .*--ac fc --apv 3 --ar 2 /);
    expect(terminal.text()).not.toContain('factura nueva');
  });

  it('con varias alícuotas, de más pregunta como siempre', async () => {
    const vouchers = INVOICES.map((invoice) => ({
      ...invoice,
      documentNumber: 30709965812,
      documentTypeCode: 80,
      ivaAliquots: [
        { amount: 21, base: 100, id: 5 },
        { amount: 10.5, base: 100, id: 4 },
      ],
      ivaAmount: 31.5,
      netAmount: 200,
      total: 231.5,
    }));

    await view(
      [
        ...correct('Facturé de más'),
        // "Como hoy": el monto, y después las alícuotas de la factura.
        [/Monto de la nota de crédito/, BACK],
        [PROBLEM, BACK],
        ...LEAVE,
      ],
      { config: {}, kind: 'Factura B', vouchers },
    );

    expect(terminal.text()).toContain('Con los importes de esta factura no se puede calcular la diferencia');
  });
});

describe('Corregirla: cortar después de emitir', () => {
  it('Ctrl+C después de una sola nota dice cuál salió, no que no se emitió nada', async () => {
    // El consultado está bloqueado: la nota sale por el 5, elegido en el flujo.
    const points = async () => [
      { blocked: true, emissionType: 'CAE', number: 3 },
      { blocked: false, emissionType: 'CAE', number: 5 },
    ];
    const session = {
      ...createLocalFirstSession('testing', arcaHistory(INVOICES), {
        config: { puntoVentaPorDefecto: undefined },
        pointOfSale: 0,
      }),
      salesPoints: createSalesPointsCache({ wsfe: points, wsfex: points }),
    };

    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Punto de venta/, '3'],
      [LIST, '00003-00000002'],
      ...correct('No tenía que facturar'),
      [/Punto de venta/, '5'],
      ...emitNote,
    ]);
    cancelAt(/Guardamos el punto de venta/);
    await runHistoryFlow({
      ...session,
      billingGateway: { ...session.billingGateway, createVoucher: emittingAll() },
    });

    expect(terminal.text()).toContain('Cancelado. Se emitió la nota de crédito C 00005-00000015.');
    expect(terminal.text()).not.toContain('No se emitió nada');
  });
});

describe('Corregirla: la factura nueva', () => {
  it('con otro cliente: nota por el total y después la factura, cada una con su ¿Emitimos?', async () => {
    const { createVoucher } = await view([
      ...correct('El cliente está mal'),
      ...emitNote,
      [NEW_INVOICE, 'Sí'],
      ...newClientInvoice,
      [EMIT, 'Sí, emitir'],
    ]);

    expect(createVoucher).toHaveBeenCalledTimes(2);
    expect(createVoucher.mock.calls[1]?.[0]).toMatchObject({ DocNro: 30111222, DocTipo: 96, ImpTotal: 200 });
    expect(terminal.text()).not.toContain('Se copian el receptor');
  });

  it('con otro concepto: lo pregunta arrancando con el de la factura y el cliente se copia', async () => {
    const { createVoucher } = await view([
      ...correct('El concepto o el detalle está mal'),
      ...emitNote,
      [NEW_INVOICE, 'Sí'],
      [/Qué estás facturando/, 'Productos'],
      [/Mismo monto/, 'Sí'],
      [OPTIONALS, []],
      [EMIT, 'Sí, emitir'],
    ]);

    expect(createVoucher.mock.calls[1]?.[0]).toMatchObject({ Concepto: 1, DocTipo: 99, ImpTotal: 200 });
  });

  it('si la nota queda sin emitir, no la ofrece y lo dice', async () => {
    await view([...correct('El cliente está mal'), [OPTIONALS, []], [EMIT, 'No, dejar sin emitir']]);

    expect(terminal.text()).toContain('no hacemos la factura nueva');
    expect(script.chooseStep.mock.calls.some(([message]) => NEW_INVOICE.test(message))).toBe(false);
  });

  it('si la nota falla, no la ofrece y lo dice', async () => {
    const createVoucher = emittingAll().mockRejectedValue(new Error('ARCA no contestó'));

    await expect(view([...correct('El cliente está mal'), ...emitNote], { createVoucher })).rejects.toThrow();

    // Se mandó: no se sabe si salió.
    expect(terminal.text()).toContain('No sabemos si la nota de crédito C salió');
    expect(terminal.text()).toContain('No hacemos la factura nueva');
  });

  it('Ctrl+C en la nota: no se emitió nada y no la ofrece', async () => {
    const session = createLocalFirstSession('testing', arcaHistory(INVOICES));

    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [LIST, '00003-00000002'],
      ...correct('El cliente está mal'),
      [OPTIONALS, []],
    ]);
    cancelAt(EMIT);
    await runHistoryFlow(session);

    expect(terminal.text()).toContain('no hacemos la factura nueva');
    expect(terminal.text()).toContain('Cancelado. No se emitió nada.');
  });

  it('dejada para después, dice qué salió y cómo seguir', async () => {
    await view([...correct('El cliente está mal'), ...emitNote, [NEW_INVOICE, 'No, la hago después']]);

    expect(terminal.text()).toContain(
      'Se emitió la nota de crédito C 00003-00000015. La factura C 00003-00000002 ya quedó anulada: no hace falta volver a elegir "Corregirla". Falta la factura nueva. Hacela desde "Emitir factura"',
    );
  });

  it('si la factura nueva queda sin emitir, no dice que no se emitió nada', async () => {
    await view([
      ...correct('El concepto o el detalle está mal'),
      ...emitNote,
      [NEW_INVOICE, 'Sí'],
      [/Qué estás facturando/, KEEP],
      [/Mismo monto/, 'Sí'],
      [/Período del servicio/, 'Un solo día'],
      [OPTIONALS, []],
      [EMIT, 'No, dejar sin emitir'],
    ]);

    expect(terminal.text()).toContain('La factura nueva no se emitió.');
    expect(terminal.text()).toContain('ya quedó anulada: no hace falta volver a elegir "Corregirla". Falta la factura');
    expect(terminal.text()).not.toContain('No se emitió nada');
  });

  it('Ctrl+C entre las dos: dice qué salió y qué falta', async () => {
    const session = createLocalFirstSession('testing', arcaHistory(INVOICES));

    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [LIST, '00003-00000002'],
      ...correct('El cliente está mal'),
      ...emitNote,
    ]);
    cancelAt(NEW_INVOICE);
    await runHistoryFlow({
      ...session,
      billingGateway: { ...session.billingGateway, createVoucher: emittingAll() },
    });

    expect(terminal.text()).toContain('Cancelado. Se emitió la nota de crédito C 00003-00000015. La factura C');
    expect(terminal.text()).toContain('Falta la factura nueva.');
    expect(terminal.text()).not.toContain('No se emitió nada');
  });

  it('Volver en la primera pregunta de la factura nueva vuelve a ofrecerla', async () => {
    await view([
      ...correct('El cliente está mal'),
      ...emitNote,
      [NEW_INVOICE, 'Sí'],
      [/A quién le facturás/, BACK],
      [NEW_INVOICE, 'No, la hago después'],
    ]);
  });
});

describe('Corregirla: volver', () => {
  it('Volver en la primera pregunta de la nota vuelve a "¿Qué salió mal?", y de ahí a las acciones', async () => {
    await view([...correct('Facturé de más'), [EXPECTED, BACK], [PROBLEM, BACK], ...LEAVE]);
  });

  it('sin punto de venta en la config, volver recorre la lista de puntos de venta', async () => {
    const points = async () => [{ blocked: false, emissionType: 'CAE', number: 5 }];
    const session = {
      ...createLocalFirstSession('testing', arcaHistory(INVOICES), {
        config: { puntoVentaPorDefecto: undefined },
        pointOfSale: 0,
      }),
      salesPoints: createSalesPointsCache({ wsfe: points, wsfex: points }),
    };

    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Punto de venta/, '3'],
      [LIST, '00003-00000002'],
      ...correct('Facturé de más'),
      [/Punto de venta/, '5'],
      [EXPECTED, BACK],
      [/Punto de venta/, BACK],
      [PROBLEM, BACK],
      ...LEAVE,
    ]);
    await runHistoryFlow(session);
  });
});

describe('Corregirla: la factura E', () => {
  const viewExport = async (steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>) => {
    vi.mocked(exportArca.authorize).mockClear();
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, '00004-00000001'],
      ...steps,
    ]);
    await runHistoryFlow(createLocalFirstSession('testing', arcaHistory([]), { pointOfSale: 4 }));
  };

  it('no tenía que facturar: la nota lleva sus ítems sin preguntar', async () => {
    await viewExport([...correct('No tenía que facturar'), ...emitNote]);

    expect(terminal.text()).toContain('arcli nce --ar 1 --apv 4');
    expect(vi.mocked(exportArca.authorize).mock.calls[0]?.[0]).toMatchObject({ Imp_total: 1500 });
  });

  it('de más: un renglón por la diferencia', async () => {
    await viewExport([...correct('Facturé de más'), [EXPECTED, '1.000'], ...emitNote]);

    expect(vi.mocked(exportArca.authorize).mock.calls[0]?.[0]).toMatchObject({ Imp_total: 500 });
  });

  it('con otro cliente: la nota, y dice que la factura nueva va por "Emitir factura"', async () => {
    await viewExport([...correct('El cliente está mal'), ...emitNote]);

    expect(exportArca.authorize).toHaveBeenCalledTimes(1);
    expect(terminal.text()).toContain('Falta la factura nueva. Hacela desde "Emitir factura"');
  });
});

describe('Corregirla: la factura E con otro detalle', () => {
  it('anula con la nota E y después copia la factura, con los ítems para cambiar', async () => {
    vi.mocked(exportArca.authorize).mockClear();
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, '00004-00000001'],
      ...correct('El concepto o el detalle está mal'),
      ...emitNote,
      [NEW_INVOICE, 'Sí'],
      [/Ítems/, editing({})],
      [/Importe total/, 'Confirmar'],
      [/Cómo te pagan/, 'En dólares'],
      [/Fecha de pago/, ''],
      [OPTIONALS, []],
      [EMIT, 'Sí, emitir'],
    ]);
    await runHistoryFlow(createLocalFirstSession('testing', arcaHistory([]), { pointOfSale: 4 }));

    expect(exportArca.authorize).toHaveBeenCalledTimes(2);
    expect(vi.mocked(exportArca.authorize).mock.calls[1]?.[0]).toMatchObject({ Cbte_Tipo: 19, Imp_total: 1500 });
  });
});

/** Los avisos de la corrección van en un panel: se lee sin sus saltos de línea. */
const newInvoiceSteps = [
  ...correct('El cliente está mal'),
  ...emitNote,
  [NEW_INVOICE, 'Sí'],
  ...newClientInvoice,
] as const;
const ORDER_NEW = /Falta la factura nueva\. Hacela/;

describe('Corregirla: la factura nueva que no se sabe si salió', () => {
  const firstOnly = () =>
    emittingAll()
      .mockImplementationOnce(async () => approved(15))
      .mockRejectedValue(new Error('read ECONNRESET'));

  it('ARCA corta después de mandarla: manda a mirar, no a hacerla', async () => {
    const createVoucher = firstOnly();

    await expect(view([...newInvoiceSteps, [EMIT, 'Sí, emitir']], { createVoucher })).rejects.toThrow('ECONNRESET');

    expect(createVoucher).toHaveBeenCalledTimes(2);
    expect(terminal.text()).toContain('No sabemos si la factura nueva salió');
    expect(terminal.text()).not.toMatch(ORDER_NEW);
  });

  it('dejada pendiente: se emite desde Pendientes, no hay que hacerla de nuevo', async () => {
    const createVoucher = emittingAll();
    const session = createLocalFirstSession('testing', arcaHistory(INVOICES));
    const getNextVoucherNumber = vi.fn(async () => {
      if (createVoucher.mock.calls.length > 0) {
        throw new Error('connect ECONNREFUSED 127.0.0.1:443');
      }

      return 15;
    });

    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [LIST, '00003-00000002'],
      ...newInvoiceSteps,
      [EMIT, 'Sí, emitir'],
      [/Lo dejamos pendiente/, 'Sí'],
    ]);
    await runHistoryFlow({
      ...session,
      billingGateway: { ...session.billingGateway, createVoucher, getNextVoucherNumber },
    }).catch(() => undefined);

    expect(terminal.text()).toContain('La factura nueva quedó en "Pendientes": emitila desde ahí');
    expect(terminal.text()).not.toMatch(ORDER_NEW);
  });

  it('hay una venta igual ya emitida y se contesta que no es otra: manda a mirar', async () => {
    const createVoucher = emittingAll();

    repeatedSale.after = () => createVoucher.mock.calls.length > 0;
    await view([...newInvoiceSteps, [EMIT, 'Sí, emitir'], [/Es otra venta/, 'No']], { createVoucher });

    expect(createVoucher).toHaveBeenCalledTimes(1);
    expect(terminal.text()).toContain('No sabemos si la factura nueva salió');
    expect(terminal.text()).not.toMatch(ORDER_NEW);
  });
});

describe('Corregirla: la nota que queda para después', () => {
  it('dejada pendiente: se emite desde Pendientes, y después falta la factura nueva', async () => {
    const session = createLocalFirstSession('testing', arcaHistory(INVOICES));
    const getNextVoucherNumber = vi.fn(async (): Promise<number> => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:443');
    });

    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [LIST, '00003-00000002'],
      ...correct('El cliente está mal'),
      ...emitNote,
      [/Lo dejamos pendiente/, 'Sí'],
    ]);
    await runHistoryFlow({
      ...session,
      billingGateway: { ...session.billingGateway, getNextVoucherNumber },
    }).catch(() => undefined);

    expect(terminal.text()).toContain('La nota de crédito C quedó en "Pendientes": emitila desde ahí');
    expect(terminal.text()).toContain('Cuando salga, falta la factura nueva');
    expect(terminal.text()).not.toContain('fijate en "Mis comprobantes"');
  });
});

describe('Corregirla: sin programar', () => {
  it('ninguno de los dos "¿Emitimos?" ofrece programar para otro día', async () => {
    await view([...newInvoiceSteps, [EMIT, 'Sí, emitir']]);

    const questions = script.chooseStep.mock.calls.filter(([message]) => EMIT.test(message));

    expect(questions).toHaveLength(2);

    for (const [, choices] of questions) {
      expect(textsOf(choices).join(' · ')).not.toContain('programar');
    }
  });
});

describe('Corregirla: lo guardado distinto de ARCA', () => {
  const saved = (number: number) => storedInvoice(issuedInvoice(number));
  const inArca = INVOICES.map((invoice) =>
    invoice.number === 2 ? { ...invoice, total: 250, netAmount: 250 } : invoice,
  );

  const viewSaved = async (steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>) => {
    const createVoucher = emittingAll();
    const session = createLocalFirstSession('produccion', arcaHistory(inArca));

    localData.store = () => memoryVoucherRecordStore([saved(1), saved(2), saved(3)]);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, '00003-00000002'],
      ...steps,
    ]);
    await runHistoryFlow({ ...session, billingGateway: { ...session.billingGateway, createVoucher } });

    return createVoucher;
  };

  it('de más: la diferencia se recalcula con el total de ARCA', async () => {
    const createVoucher = await viewSaved([...correct('Facturé de más'), [EXPECTED, '150'], ...emitNote]);

    expect(createVoucher.mock.calls[0]?.[0]).toMatchObject({ ImpTotal: 100 });
  });

  it('la nota por el total se compara con el de ARCA: anula, y ofrece la factura nueva', async () => {
    const createVoucher = await viewSaved([
      ...correct('El cliente está mal'),
      ...emitNote,
      [NEW_INVOICE, 'No, la hago después'],
    ]);

    expect(createVoucher.mock.calls[0]?.[0]).toMatchObject({ ImpTotal: 250 });
    expect(terminal.text()).not.toContain('no la anula entera');
  });
});

describe('Corregirla: la nota por el total de una A con dos alícuotas y exento', () => {
  it('lleva todos los importes', async () => {
    const vouchers = INVOICES.map((invoice) => ({
      ...invoice,
      documentNumber: 30709965812,
      documentTypeCode: 80,
      exemptAmount: 50,
      ivaAliquots: [
        { amount: 21, base: 100, id: 5 },
        { amount: 10.5, base: 100, id: 4 },
      ],
      ivaAmount: 31.5,
      netAmount: 200,
      total: 281.5,
    }));
    const createVoucher = emittingAll();

    await view(
      [...correct('No tenía que facturar'), [/Condición frente al IVA/, 'Responsable inscripto'], ...emitNote],
      { config: {}, createVoucher, kind: 'Factura A', vouchers },
    );

    expect(createVoucher.mock.calls[0]?.[0]).toMatchObject({
      ImpIVA: 31.5,
      ImpNeto: 200,
      ImpOpEx: 50,
      ImpTotal: 281.5,
      Iva: expect.arrayContaining([
        { BaseImp: 100, Id: 5, Importe: 21 },
        { BaseImp: 100, Id: 4, Importe: 10.5 },
      ]),
    });
  });
});

describe('Corregirla: una factura con tributos', () => {
  const withTaxes = INVOICES.map((invoice) => ({ ...invoice, taxesAmount: 10 }));

  it('no ofrece lo que anula: la nota solo puede ser parcial', async () => {
    await view([[ACTION, 'Corregirla'], [PROBLEM, BACK], ...LEAVE], { vouchers: withTaxes });

    expect(offered(PROBLEM)).toMatch(/Facturé de más.*Facturé de menos/s);
    expect(offered(PROBLEM)).not.toMatch(/El cliente|El concepto|No tenía/);
  });
});

describe('Corregirla: una nota que no anula la factura entera', () => {
  // Una alícuota que no se deduce (15%): el monto se pregunta.
  const vouchers = INVOICES.map((invoice) => ({
    ...invoice,
    documentNumber: 30709965812,
    documentTypeCode: 80,
    ivaAmount: 30,
    netAmount: 200,
    total: 230,
  }));

  it('pide el monto como siempre, y no hace la factura nueva', async () => {
    await view(
      [
        ...correct('El cliente está mal'),
        [/Monto de la nota de crédito/, '50'],
        [/Condición frente al IVA/, 'Consumidor final'],
        [/Alícuota de IVA/, '21%'],
        ...emitNote,
      ],
      { config: {}, kind: 'Factura B', vouchers },
    );

    expect(terminal.text()).toContain('no la anula entera');
    expect(script.chooseStep.mock.calls.some(([message]) => NEW_INVOICE.test(message))).toBe(false);
  });
});
