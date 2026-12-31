import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FacturaA } from '../../../modules/catalog/voucher-values';
import type { ExportIssuedVoucher, ExportVoucherQuery } from '../../../modules/export/export.types';
import { BACK } from '../../../modules/interactive/wizard';
import { NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { at } from '../../../testing/indices';
import { printed } from '../../../testing/printed';
import type { CliArcaRuntime } from '../../arca-runtime';
import { runHistoryFlow } from '../history.flow';
import type { InteractiveSession } from '../session';

import { createScript, onlyChoices } from './script';

let script = createScript([]);

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  // La pregunta del PDF: acá siempre es "No" (la prueba history.flow.pdf.test.ts).
  chooseOne: async () => 'no',
  chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
    script.chooseStepWhileLoading(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));

/** La factura E de servicios de testing y una nota de credito sobre ella, en el punto de venta 4. */
const INVOICE: ExportIssuedVoucher = {
  activities: [620100],
  arcaType: 19,
  cae: '76443017205075',
  caeExpiration: '20261109',
  clientAddress: '123 Main St, Miami, FL',
  clientCountryCuit: 55000002126,
  clientName: 'ACME LLC',
  currencyCode: 'DOL',
  date: '20261030',
  destinationCountry: 212,
  exchangeRate: 1174.605,
  exportType: 2,
  number: 1,
  pointOfSale: 4,
  result: 'A',
  total: 1500,
};

const CREDIT_NOTE: ExportIssuedVoucher = {
  ...INVOICE,
  arcaType: 21,
  associatedVoucher: { arcaType: 19, number: 1, pointOfSale: 4 },
  cae: '76453017205075',
  total: 200,
};

const VOUCHERS = [INVOICE, CREDIT_NOTE];

const exportGateway = {
  getDestinationCountries: vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]),
  getLastVoucherNumber: vi.fn(
    async (arcaType: number, pointOfSale: number) =>
      VOUCHERS.filter((voucher) => voucher.arcaType === arcaType && voucher.pointOfSale === pointOfSale).length,
  ),
  getVoucher: vi.fn(
    async (query: ExportVoucherQuery) =>
      VOUCHERS.find(
        (voucher) =>
          voucher.arcaType === query.arcaType &&
          voucher.number === query.number &&
          voucher.pointOfSale === query.pointOfSale,
      ) ?? null,
  ),
};

const createExportGateway = vi.fn(() => exportGateway);

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return createExportGateway();
    }
  },
}));

function createSession(facturaA?: FacturaA): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
    historyGateway: { getLastNumber: vi.fn(async () => 0), getVoucher: vi.fn() },
    runtime: {
      config: { cert: {}, emisor: { facturaA }, key: {}, output: {} },
      environment: 'testing',
      pointOfSale: 4,
    } as unknown as CliArcaRuntime,
    salesPoints: NO_SALES_POINTS,
    service: {} as never,
  };
}

describe('consultar comprobantes de exportación E', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  it('ofrece la E y sus notas además de los 21 tipos de wsfe', async () => {
    script = createScript([[/Qué comprobantes querés consultar/, BACK]]);

    await runHistoryFlow(createSession());

    const names = onlyChoices(at(script.chooseStep.mock.calls, 0)[1]).map((choice) => choice.name);

    expect(names).toHaveLength(24);
    expect(names.slice(-3)).toEqual([
      'Factura de exportación E',
      'Nota de débito de exportación E',
      'Nota de crédito de exportación E',
    ]);
    expect(createExportGateway).not.toHaveBeenCalled();
  });

  it('con `emisor.facturaA` configurada, al lado de cada A va el sujeto a retención, con su propia lista', async () => {
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura A sujeta a retención'],
      [/factura A sujeta a retención querés ver/, BACK],
    ]);

    const session = createSession('comun');

    vi.mocked(session.historyGateway.getLastNumber).mockResolvedValue(1);
    vi.mocked(session.historyGateway.getVoucher).mockResolvedValue({
      date: '20261101',
      documentNumber: 30709965812,
      documentTypeCode: 80,
      ivaAmount: 210,
      netAmount: 1000,
      number: 1,
      result: 'A',
      total: 1210,
    });

    await runHistoryFlow(session);

    const names = onlyChoices(at(script.chooseStep.mock.calls, 0)[1]).map((choice) => choice.name);

    expect(names).toHaveLength(28);
    expect(names.slice(0, 2)).toEqual(['Factura A', 'Factura A sujeta a retención']);
    expect(session.historyGateway.getLastNumber).toHaveBeenCalledWith(4, 51);
  });

  it('lista las facturas E por wsfex y muestra el detalle como `arcli consultar fe`', async () => {
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, '00004-00000001'],
      [/Qué factura de exportación E querés ver/, BACK],
    ]);

    const session = createSession();

    await runHistoryFlow(session);

    expect(exportGateway.getLastVoucherNumber).toHaveBeenCalledWith(19, 4);
    expect(exportGateway.getLastVoucherNumber).toHaveBeenCalledTimes(1);
    expect(session.historyGateway.getLastNumber).not.toHaveBeenCalled();

    const rows = onlyChoices(at(script.chooseStep.mock.calls, 1)[1]).map((choice) => choice.name);

    expect(rows[0]).toContain('ACME LLC');
    expect(rows[0]).toContain('CAE 76443017205075');

    const output = printed();

    expect(output).toContain('FACTURA DE EXPORTACIÓN E');
    expect(output).toContain('123 Main St, Miami, FL');
    expect(output).toContain('76443017205075');
    expect(output).toContain('APROBADO');
  });

  it('el detalle nombra el país con la tabla de WSFEX, pedida una sola vez mientras se recorre la lista', async () => {
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, '00004-00000001'],
      [/Qué factura de exportación E querés ver/, '00004-00000001'],
      [/Qué factura de exportación E querés ver/, BACK],
    ]);

    await runHistoryFlow(createSession());

    expect(printed()).toMatch(/País de destino\s+212 - ESTADOS UNIDOS/);
    expect(exportGateway.getDestinationCountries).toHaveBeenCalledTimes(1);
  });

  it('si la tabla de países falla, el detalle sale igual, con el código', async () => {
    exportGateway.getDestinationCountries.mockRejectedValueOnce(new Error('connect ETIMEDOUT'));
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, '00004-00000001'],
      [/Qué factura de exportación E querés ver/, BACK],
    ]);

    await runHistoryFlow(createSession());

    expect(printed()).toMatch(/País de destino\s+212\s+│/);
    expect(printed()).toContain('APROBADO');
  });

  it('la nota E muestra la factura que ajusta', async () => {
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Nota de crédito de exportación E'],
      [/Qué nota de crédito de exportación E querés ver/, '00004-00000001'],
      [/Qué nota de crédito de exportación E querés ver/, BACK],
    ]);

    await runHistoryFlow(createSession());

    expect(exportGateway.getLastVoucherNumber).toHaveBeenCalledWith(21, 4);
    expect(printed()).toContain('Factura de exportación E 00004-00000001');
  });

  it('busca una E por número en otro punto de venta y avisa si no existe', async () => {
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, 'Ingresar el número a mano'],
      [/Punto de venta/, '7'],
      [/^Número/, '1'],
      [/Qué factura de exportación E querés ver/, BACK],
    ]);

    await runHistoryFlow(createSession());

    expect(exportGateway.getVoucher).toHaveBeenLastCalledWith({ arcaType: 19, number: 1, pointOfSale: 7 });
    expect(printed()).toContain('No existe la factura de exportación E N° 00007-00000001.');
  });
});

describe('consultar comprobantes A, B y C con datos raros', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  it('un comprobante sin CAE, con un documento que ARCLI no conoce y en otra moneda se lista y se muestra', async () => {
    const odd = {
      cae: undefined,
      concept: 3,
      currency: '060',
      date: '20261031',
      documentNumber: 1234567,
      documentTypeCode: 89,
      exchangeRate: 1600.25,
      ivaAmount: 0,
      netAmount: 0,
      number: 2,
      result: 'R',
      total: 0,
    };
    const session = createSession();

    vi.mocked(session.historyGateway.getLastNumber).mockResolvedValue(2);
    vi.mocked(session.historyGateway.getVoucher).mockImplementation(async (number) => (number === 2 ? odd : undefined));
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, '00004-00000002'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(session);

    const output = printed();

    expect(output).toContain('00004-00000002');
    expect(output).toMatch(/RECHAZAD/);
    expect(output).toMatch(/CAE\s+sin CAE/);
    expect(output).not.toContain('N/D');
  });

  it('un punto de venta sin comprobantes lo dice, y volver sale de la consulta', async () => {
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Nota de crédito B'],
      [/Qué nota de crédito B querés ver/, BACK],
    ]);

    await runHistoryFlow(createSession());

    expect(printed()).toContain('en el punto de venta 4');
  });
});
