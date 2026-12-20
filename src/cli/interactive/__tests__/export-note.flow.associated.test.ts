import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { BACK, runWizard } from '../../../modules/interactive/wizard';
import { exportAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway, NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { exportNoteSteps, runExportNoteFlow } from '../export-note.flow';
import type { InteractiveSession } from '../session';

import { createScript, noteExportItem } from './script';

/*
 * Lo que la nota E toma del comprobante asociado: la cotización que propone, el tope del total y la descripción del
 * incoterm, también al volver y elegir otro. El resto de la nota E está en `export-note.flow.test.ts`.
 */

let script = createScript([]);

/** La factura E de servicios de testing: punto de venta 4, numero 1. */
const INVOICE: ExportIssuedVoucher = {
  activities: [620100],
  arcaType: 19,
  clientAddress: '123 Main St, Miami, FL',
  clientCountryCuit: 55000002126,
  clientName: 'ACME LLC',
  currencyCode: 'DOL',
  date: '20261030',
  destinationCountry: 212,
  exchangeRate: 1174.605,
  exportType: 2,
  language: 1,
  number: 1,
  paymentTerms: 'Transferencia Internacional',
  pointOfSale: 4,
  result: 'A',
  total: 1500,
};

const gateway: ExportGateway = {
  authorize: vi.fn(async () =>
    exportAnswer({
      FEXAuthorizeResult: {
        FEXErr: { ErrCode: 0, ErrMsg: 'OK' },
        FEXEvents: { EventCode: 0, EventMsg: '' },
        FEXResultAuth: {
          Cae: '76453017205075',
          Cbte_nro: 1,
          Cbte_tipo: 20,
          Cuit: 20111111112,
          Fch_cbte: '20261109',
          Fch_venc_Cae: '20261119',
          Id: 2,
          Motivos_Obs: '',
          Punto_vta: 4,
          Reproceso: 'N',
          Resultado: 'A',
        },
      },
    }),
  ),
  checkPermit: async () => 'OK',
  getActivities: async () => [{ id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' }],
  getCurrencies: async () => [{ code: 'DOL', name: 'Dólar Estadounidense' }],
  getDestinationCountries: async () => [{ code: 212, name: 'ESTADOS UNIDOS' }],
  getDestinationCountryCuits: async () => [{ countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 }],
  getIncoterms: async () => [],
  getLanguages: async () => [{ id: 1, name: 'Español' }],
  getLastRequestId: async () => 1,
  getLastVoucherNumber: vi.fn(async () => 0),
  getQuotations: async () => [],
  getSalesPoints: async () => [],
  getUnits: async () => [{ id: 7, name: 'unidades' }],
  getVoucher: vi.fn(async (query) => (query.number === INVOICE.number ? INVOICE : null)),
};

// El comando equivalente sale con las comillas de la shell del SO: POSIX fijo para que el CI en Windows espere lo mismo.
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof script.chooseFromFilterList>) =>
    script.chooseFromFilterList(...args),
  editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(args[0], args[1]),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
    script.chooseStep(message, [
      { name: yesLabel, value: true },
      { name: noLabel, value: false },
    ]),
  chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
    script.chooseStepWhileLoading(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return gateway;
    }
  },
}));

vi.mock('../../commands/export.command.pdf', () => ({
  attachExportPdf: async (result: unknown) => result,
}));

function createSession(): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: fakeBillingGateway(),
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: {
      config: arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 4 }),
      cuit: 20111111112,
      environment: 'testing',
      pointOfSale: 4,
    } as unknown as CliArcaRuntime,
    salesPoints: NO_SALES_POINTS,
    service: {} as never,
  };
}

function printed(): string {
  return stripAnsi(
    vi
      .mocked(process.stdout.write)
      .mock.calls.map(([chunk]) => String(chunk))
      .join(''),
  );
}
describe('notas E: la cotización, el tope y otro asociado', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.mocked(gateway.authorize).mockClear();
    vi.mocked(gateway.getVoucher).mockImplementation(async (query) =>
      query.number === INVOICE.number ? INVOICE : null,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  /** Un paso al final que vuelve una vez: asi se retrocede hasta el asociado y se elige otro. */
  function stepBackOnce() {
    let returned = false;

    return {
      name: 'despues',
      run: async () => {
        if (returned) {
          return {};
        }

        returned = true;

        return BACK;
      },
    };
  }

  const goods = { ...INVOICE, exportType: 1 as const, incoterm: 'FOB' };

  it('con otro asociado, la cotización arranca con la de ese, no con la escrita para el anterior', async () => {
    const invoices: Record<number, ExportIssuedVoucher> = {
      2: { ...goods, number: 2 },
      3: { ...goods, exchangeRate: 1250.5, number: 3 },
    };
    const notesGateway: ExportGateway = { ...gateway, getVoucher: async (query) => invoices[query.number] ?? null };

    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '2'],
      [/En qué moneda va la nota/, 'En USD'],
      [/Cotización de USD/, '1.300'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, []],
      [/Agregamos algún opcional/, BACK],
      [/Permisos de embarque/, BACK],
      [/^Ítems de .*: modificá o eliminá ítems/, BACK],
      [/Cotización de USD/, BACK],
      [/En qué moneda va la nota/, BACK],
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '3'],
      [/En qué moneda va la nota/, 'En USD'],
      [/^Cotización de USD \(la de la factura E es 1\.250,50\):$/, '1250,50'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, []],
    ]);

    await runWizard([...exportNoteSteps('credito', createSession(), notesGateway, 4), stepBackOnce()], {});

    const rates = script.askTextStep.mock.calls.filter(([message]) => message.startsWith('Cotización de USD'));

    expect(rates[0]?.[1]?.previousAnswer).toBe('1174,605');
    expect(rates.at(-1)?.[1]?.previousAnswer).toBe('1250,50');
  });

  it('si el asociado no trae su cotización, la pregunta no propone ninguna', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue({ ...goods, exchangeRate: 0 });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      [/^Cotización de USD:$/, '1.200'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, []],
    ]);

    await runWizard(exportNoteSteps('credito', createSession(), gateway, 4), {});

    const rate = script.askTextStep.mock.calls.find(([message]) => message.startsWith('Cotización de USD'));

    expect(rate?.[1]?.previousAnswer).toBeUndefined();
  });

  it('la nota de débito no tiene el tope del total del asociado', async () => {
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('5.000'),
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createSession(), 'debito');

    const [total] = script.chooseStep.mock.calls.filter(([message]) => /^Importe total/.test(message));

    expect(total?.[1][0]).toMatchObject({ disabled: false, short: 'Confirmar' });
    expect(printed()).toContain("arcli nde --ar 1 --apv 4 --item 'Según detalle|1|5000' --testing --emitir");
  });

  it('con otra factura del mismo incoterm, la descripción del incoterm también arranca como la primera vez', async () => {
    const invoices: Record<number, ExportIssuedVoucher> = {
      2: { ...goods, incotermDescription: 'Free on board', number: 2 },
      3: { ...goods, incotermDescription: 'FOB Rosario', number: 3 },
    };
    const notesGateway: ExportGateway = { ...gateway, getVoucher: async (query) => invoices[query.number] ?? null };

    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '2'],
      [/En qué moneda va la nota/, 'En USD'],
      [/Cotización de USD/, '1174,605'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, ['Descripción del incoterm']],
      [/Descripción del incoterm FOB/, 'FOB Buenos Aires'],
      [/Agregamos algún opcional/, BACK],
      [/Permisos de embarque/, BACK],
      [/^Ítems de .*: modificá o eliminá ítems/, BACK],
      [/Cotización de USD/, BACK],
      [/En qué moneda va la nota/, BACK],
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '3'],
      [/En qué moneda va la nota/, 'En USD'],
      [/Cotización de USD/, '1174,605'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, []],
    ]);

    const state = await runWizard(
      [...exportNoteSteps('credito', createSession(), notesGateway, 4), stepBackOnce()],
      {},
    );
    const lastSelection = script.chooseManyStep.mock.calls.at(-1);
    const shown = Object.fromEntries((lastSelection?.[1] ?? []).map((choice) => [choice.name, choice.description]));

    expect(lastSelection?.[2]).toEqual([]);
    expect(shown).toMatchObject({ 'Descripción del incoterm': 'FOB Rosario' });
    expect(state?.options).toEqual({});
  });
});
