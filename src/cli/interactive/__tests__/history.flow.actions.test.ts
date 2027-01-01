import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { createSalesPointsCache } from '../../../modules/interactive/sales-points';
import { BACK } from '../../../modules/interactive/wizard';
import type { SalesPoint } from '../../../modules/parameters/parameters';
import { type IssuedVoucher, VoucherQueryError } from '../../../modules/vouchers/voucher-history';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { runHistoryFlow } from '../history.flow';
import { runQueriesMenu } from '../queries.flow';

import {
  arcaHistory,
  createLocalFirstSession,
  issuedInvoice,
  localData,
  storedInvoice,
  textsOf,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, KEEP, noteExportItem, type ScriptedAnswer } from './script';

/*
 * Mis comprobantes: hacer una nota o repetir desde el comprobante que se está viendo, sin volver a elegirlo.
 */

const ACTION = /¿Qué hacemos con este comprobante/;
const CREDIT = 'Hacer una nota de crédito';
const DEBIT = 'Hacer una nota de débito';
const REPEAT = 'Repetirlo';
const DONT_EMIT = 'No, dejar sin emitir';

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
    // Qué se hace con el comprobante: Esc es "Volver". Las demás `chooseOne` son listas comunes.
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
// El comando equivalente sale con las comillas de la shell del SO: POSIX fijo para el CI en Windows.
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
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

const exportGateway = {
  getActivities: vi.fn(async () => [{ id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' }]),
  getCurrencies: vi.fn(async () => [{ code: 'DOL', name: 'Dólar Estadounidense' }]),
  getDestinationCountries: vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]),
  getDestinationCountryCuits: vi.fn(async () => [
    { countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 },
  ]),
  getIncoterms: vi.fn(async () => []),
  getLanguages: vi.fn(async () => [{ id: 1, name: 'Español' }]),
  getLastRequestId: vi.fn(async () => 1),
  getLastVoucherNumber: vi.fn(async () => 1),
  getQuotations: vi.fn(async () => []),
  getUnits: vi.fn(async () => [{ id: 7, name: 'unidades' }]),
  getVoucher: vi.fn(async (): Promise<ExportIssuedVoucher> => EXPORT_INVOICE),
};

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return exportGateway;
    }
  },
}));

const terminal = useTerminalCapture();

const INVOICES = [1, 2, 3].map((number) => issuedInvoice(number));

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

const salesPoint = (number: number, blocked = false): SalesPoint => ({
  blocked,
  emissionType: 'CAE',
  number,
});

const salesPoints = (...points: SalesPoint[]) =>
  createSalesPointsCache({ wsfe: async () => points, wsfex: async () => points });

interface ViewOptions {
  readonly config?: Record<string, unknown>;
  readonly vouchers?: readonly IssuedVoucher[];
}

/** Mira la factura C 2 y contesta `steps`, desde la pregunta de qué hacer. */
async function view(
  steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>,
  { vouchers = INVOICES, config }: ViewOptions = {},
) {
  const gateway = arcaHistory(vouchers);
  const session = createLocalFirstSession('testing', gateway, { config });

  script = createScript([
    [/Qué comprobantes querés consultar/, 'Factura C'],
    [/Qué factura C querés ver/, '00003-00000002'],
    ...steps,
  ]);
  await runHistoryFlow(session);

  return { gateway, session };
}

const offered = () => textsOf(script.chooseStep.mock.calls.find(([message]) => ACTION.test(message))?.[1]).join(' · ');

const LEAVE_LIST = [/Qué factura C querés ver/, BACK] as const;

const creditNoteSteps = [
  [/Total o parcial/, 'Anular el total'],
  [/Agregamos algún opcional/, []],
  [/Emitimos/, DONT_EMIT],
] as const;

describe('Mis comprobantes: las acciones de una factura C', () => {
  it('ofrece mandar, PDF, las dos notas y repetir, en ese orden, y arranca en "Volver"', async () => {
    await view([[ACTION, 'Volver'], LEAVE_LIST]);

    expect(offered()).toMatch(
      /Mandar por email.*Mandar por WhatsApp.*Generar el PDF.*nota de crédito.*nota de débito.*Repetirlo.*Volver/s,
    );
    expect(script.chooseStep.mock.calls.find(([message]) => ACTION.test(message))?.[1].at(-1)).toMatchObject({
      value: 'no',
    });
  });

  it('sin CAE no pregunta nada', async () => {
    await view([LEAVE_LIST], { vouchers: INVOICES.map((invoice) => ({ ...invoice, cae: undefined })) });

    expect(script.chooseStep.mock.calls.some(([message]) => ACTION.test(message))).toBe(false);
  });

  it('la nota de crédito sale con esa factura asociada, sin preguntar cuál, y al terminar deja la consulta', async () => {
    const { session } = await view([[ACTION, CREDIT], ...creditNoteSteps]);

    expect(terminal.text()).toMatch(/arcli ncc .*--ac fc --apv 3 --ar 2 /);
    expect(session.billingGateway.createVoucher).not.toHaveBeenCalled();
    expect(script.chooseStep.mock.calls.filter(([message]) => /Sobre qué|A qué la asociamos/.test(message))).toEqual(
      [],
    );
  });

  it('la de débito también', async () => {
    await view([
      [ACTION, DEBIT],
      [/Monto de la nota de débito/, '50'],
      [/Agregamos algún opcional/, []],
      [/Emitimos/, DONT_EMIT],
    ]);

    expect(terminal.text()).toMatch(/arcli ndc .*--ac fc --apv 3 --ar 2 /);
  });

  it('Volver en la primera pregunta vuelve a las acciones del comprobante, no al menú', async () => {
    await view([[ACTION, CREDIT], [/Total o parcial/, BACK], [ACTION, 'Volver'], LEAVE_LIST]);
  });

  it('Volver en la segunda pregunta vuelve a la primera, no a elegir el asociado', async () => {
    await view([
      [ACTION, CREDIT],
      [/Total o parcial/, 'Parcial'],
      [/Monto de la nota/, BACK],
      [/Total o parcial/, BACK],
      [ACTION, 'Volver'],
      LEAVE_LIST,
    ]);
  });

  it('Repetirlo copia esa factura sin preguntar cuál, y Volver vuelve al comprobante', async () => {
    await view([[ACTION, REPEAT], [/Mismo monto/, BACK], [ACTION, 'Volver'], LEAVE_LIST]);

    expect(terminal.text()).toContain('00003-00000002');
    expect(script.chooseStep.mock.calls.filter(([message]) => /repet/i.test(message))).toEqual([]);
  });

  it('lo que repite es lo de esa factura', async () => {
    await view([
      [ACTION, REPEAT],
      [/Mismo monto/, 'Sí'],
      [/Período del servicio/, 'Un solo día'],
      [/Agregamos algún opcional/, []],
      [/Emitimos/, DONT_EMIT],
    ]);

    expect(terminal.text()).toMatch(/arcli fc -m 200 /);
  });

  it('sin punto de venta en la config usa el de la consulta, si está habilitado', async () => {
    const gateway = arcaHistory(INVOICES);
    const session = {
      ...createLocalFirstSession('testing', gateway, { config: { puntoVentaPorDefecto: undefined }, pointOfSale: 0 }),
      salesPoints: salesPoints(salesPoint(3)),
    };

    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Punto de venta/, '3'],
      [/Qué factura C querés ver/, '00003-00000002'],
      [ACTION, CREDIT],
      ...creditNoteSteps,
    ]);
    await runHistoryFlow(session);

    expect(terminal.text()).toContain('--pv 3');
  });

  it('si el consultado está bloqueado, pide otro punto de venta antes de la nota', async () => {
    const session = {
      ...createLocalFirstSession('testing', arcaHistory(INVOICES), {
        config: { puntoVentaPorDefecto: undefined },
        pointOfSale: 0,
      }),
      salesPoints: salesPoints(salesPoint(3, true), salesPoint(5)),
    };

    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Punto de venta/, '3'],
      [/Qué factura C querés ver/, '00003-00000002'],
      [ACTION, CREDIT],
      [/Punto de venta/, '5'],
      ...creditNoteSteps,
    ]);
    await runHistoryFlow(session);

    expect(terminal.text()).toContain('El punto de venta 3 no está habilitado');
    expect(terminal.text()).toContain('--apv 3');
    expect(terminal.text()).toContain('--pv 5');
  });

  it('en producción, con lo guardado distinto de ARCA, la nota sale con lo de ARCA', async () => {
    const saved = INVOICES.map((invoice) => storedInvoice({ ...invoice, total: 999 }));

    localData.store = () => memoryVoucherRecordStore(saved);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, '00003-00000002'],
      [ACTION, CREDIT],
      ...creditNoteSteps,
    ]);
    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES)));

    expect(terminal.text()).toMatch(/arcli ncc .*--ac fc --apv 3 --ar 2 /);
    expect(terminal.text()).toContain('arcli ncc -m 200 ');
  });
});

describe('Mis comprobantes: las acciones de una factura E', () => {
  const viewExport = async (steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>) => {
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, '00004-00000001'],
      ...steps,
    ]);
    await runHistoryFlow(createLocalFirstSession('testing', arcaHistory([]), { pointOfSale: 4 }));
  };
  const LEAVE = [/Qué factura de exportación E querés ver/, BACK] as const;

  it('ofrece las dos notas y repetir', async () => {
    await viewExport([[ACTION, 'Volver'], LEAVE]);

    expect(offered()).toMatch(/nota de crédito.*nota de débito.*Repetirlo/s);
  });

  it('la nota de débito E sale con esa factura asociada', async () => {
    await viewExport([
      [ACTION, DEBIT],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('5.000'),
      [/Agregamos algún opcional/, []],
      [/Emitimos/, DONT_EMIT],
    ]);

    expect(terminal.text()).toContain('arcli nde --ar 1 --apv 4');
  });

  it('Volver en la primera pregunta de la nota o de repetir vuelve a la factura', async () => {
    await viewExport([
      [ACTION, CREDIT],
      [/En qué moneda va la nota/, BACK],
      [ACTION, REPEAT],
      [/Ítems/, BACK],
      [ACTION, 'Volver'],
      LEAVE,
    ]);

    expect(terminal.text()).toContain('Se copian el cliente ACME LLC');
  });
});

describe('Mis comprobantes sin punto de venta en la config: desde una nota E se puede volver', () => {
  const session = () => ({
    ...createLocalFirstSession('testing', arcaHistory([]), {
      config: { puntoVentaPorDefecto: undefined },
      pointOfSale: 0,
    }),
    salesPoints: salesPoints(salesPoint(4)),
  });
  const toInvoice = [
    [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
    [/Punto de venta/, '4'],
    [/Qué factura de exportación E querés ver/, '00004-00000001'],
  ] as const;
  const leave = [
    [ACTION, 'Volver'],
    [/Qué factura de exportación E querés ver/, BACK],
  ] as const;

  it('Esc en la primera pregunta vuelve a la factura', async () => {
    script = createScript([...toInvoice, [ACTION, CREDIT], [/En qué moneda va la nota/, BACK], ...leave]);

    await runHistoryFlow(session());
  });

  it('si ARCA falla al buscar el comprobante elegido, lo dice una vez y vuelve a la factura', async () => {
    exportGateway.getVoucher
      .mockClear()
      .mockResolvedValueOnce(EXPORT_INVOICE)
      .mockRejectedValueOnce(new VoucherQueryError('ARCA no contestó bien', {}, 'Volvé a consultar.', 'prueba'))
      // Con el bucle, la tercera consulta corta el test en vez de colgarlo.
      .mockRejectedValue(new Error('consultó de nuevo'));
    script = createScript([...toInvoice, [ACTION, CREDIT], ...leave]);

    await runHistoryFlow(session());

    expect(exportGateway.getVoucher).toHaveBeenCalledTimes(2);
    expect(terminal.text()).toContain('ARCA no contestó bien');
    exportGateway.getVoucher.mockReset().mockImplementation(async () => EXPORT_INVOICE);
  });
});

describe('Mis comprobantes desde Consultas', () => {
  const toActions = [
    [/Qué querés consultar/, 'Mis comprobantes'],
    [/Qué comprobantes querés consultar/, 'Factura C'],
    [/Qué factura C querés ver/, '00003-00000002'],
    [ACTION, CREDIT],
  ] as const;
  const session = () => createLocalFirstSession('testing', arcaHistory(INVOICES));

  it('al terminar la nota vuelve al menú principal', async () => {
    script = createScript([...toActions, ...creditNoteSteps]);

    await runQueriesMenu(session());
  });

  it('Ctrl+C en la nota dice que no se emitió nada y vuelve al menú principal', async () => {
    script = createScript(toActions);
    const answer = script.chooseStep.getMockImplementation()!;

    script.chooseStep.mockImplementation((message, ...rest) =>
      /Total o parcial/.test(message)
        ? Promise.reject(Object.assign(new Error('Ctrl+C'), { name: 'ExitPromptError' }))
        : answer(message, ...rest),
    );

    await runQueriesMenu(session());

    expect(terminal.text()).toContain('Cancelado. No se emitió nada.');
  });
});

describe('Mis comprobantes: la nota de una FCE y de un recibo', () => {
  const viewKind = async (
    name: string,
    question: RegExp,
    vouchers: readonly IssuedVoucher[],
    steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>,
  ) => {
    script = createScript([
      [/Qué comprobantes querés consultar/, name],
      [question, '00003-00000002'],
      [ACTION, CREDIT],
      ...steps,
    ]);
    await runHistoryFlow(createLocalFirstSession('testing', arcaHistory(vouchers)));
  };

  it('desde una FCE C', async () => {
    await viewKind(
      'Factura de crédito electrónica C',
      /Qué factura de crédito electrónica C querés ver/,
      INVOICES.map((invoice) => ({ ...invoice, documentNumber: 30709965812, documentTypeCode: 80 })),
      [
        [/Total o parcial/, 'Anular el total'],
        [/Condición frente al IVA/, KEEP],
        [/rechazó la factura/, 'No'],
        [/Agregamos algún opcional/, []],
        [/Emitimos/, DONT_EMIT],
      ],
    );

    expect(terminal.text()).toMatch(/arcli ncec .*--ac fcec --apv 3 --ar 2 /);
  });

  it('desde un recibo C', async () => {
    await viewKind('Recibo C', /Qué recibo C querés ver/, INVOICES, creditNoteSteps);

    expect(terminal.text()).toMatch(/arcli ncc .*--ac rc --apv 3 --ar 2 /);
  });
});
