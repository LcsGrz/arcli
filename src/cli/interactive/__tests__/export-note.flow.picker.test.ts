import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import { EXPORT_VOUCHER_KIND } from '../../../modules/export/export.kinds';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { BACK } from '../../../modules/interactive/wizard';
import { formatEmptyVoucherList } from '../../../modules/vouchers/voucher-history.presenter';
import { fakeBillingGateway, NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { runExportNoteFlow } from '../export-note.flow';
import type { InteractiveSession } from '../session';

import { createScript, noteExportItem, onlyChoices } from './script';

/*
 * La nota de crédito y de débito E eligen la factura con el mismo selector que las notas A, B y C: la lista de las
 * últimas con filtro y "Cargar más", o "Ingresar el número a mano", con los mismos textos si no hay ninguna o si el
 * número no existe.
 */

let script = createScript([]);

/** Las facturas E de servicios del punto de venta 4: la última es la 40, más que una tanda. */
const LAST_NUMBER = 40;

const invoice = (number: number): ExportIssuedVoucher => ({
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
  number,
  paymentTerms: 'Transferencia Internacional',
  pointOfSale: 4,
  result: 'A',
  total: 1500,
});

const gateway: ExportGateway = {
  authorize: vi.fn(),
  checkPermit: async () => 'OK',
  getActivities: async () => [{ id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' }],
  getCurrencies: async () => [{ code: 'DOL', name: 'Dólar Estadounidense' }],
  getDestinationCountries: async () => [{ code: 212, name: 'ESTADOS UNIDOS' }],
  getDestinationCountryCuits: async () => [{ countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 }],
  getIncoterms: async () => [],
  getLanguages: async () => [{ id: 1, name: 'Español' }],
  getLastRequestId: async () => 1,
  getLastVoucherNumber: vi.fn(async () => LAST_NUMBER),
  getQuotations: async () => [],
  getSalesPoints: async () => [],
  getUnits: async () => [{ id: 7, name: 'unidades' }],
  getVoucher: vi.fn(async (query) =>
    query.arcaType === 19 && query.pointOfSale === 4 && query.number <= LAST_NUMBER ? invoice(query.number) : null,
  ),
};

// El comando equivalente sale con las comillas de la shell del SO: POSIX fijo para que el CI en Windows espere lo mismo.
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof script.chooseFromFilterList>) =>
    script.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(args[0], args[1]),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
    script.chooseStepWhileLoading(...args),
  editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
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

/** Las opciones de la lista de facturas E que se mostró. */
function pickerChoices(): string[] {
  const call = script.chooseStep.mock.calls.find(([message]) => /^¿Sobre qué factura de exportación E\?/.test(message));

  return onlyChoices(call?.[1] ?? []).map((choice) => stripAnsi(choice.name));
}

const KINDS = [
  { command: 'nce', kind: 'credito' },
  { command: 'nde', kind: 'debito' },
] as const;

beforeEach(() => {
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.mocked(gateway.getLastVoucherNumber).mockClear();
  vi.mocked(gateway.getLastVoucherNumber).mockImplementation(async () => LAST_NUMBER);
});

afterEach(() => {
  vi.restoreAllMocks();
  expect(script.remaining()).toBe(0);
});

/** La factura E 39 sale rechazada en ARCA: una nota E no la puede ajustar. Al terminar el test, todas aprobadas. */
function rejectInvoice39(): void {
  vi.mocked(gateway.getVoucher).mockClear();
  vi.mocked(gateway.getVoucher).mockImplementation(async (query) =>
    query.arcaType === 19 && query.pointOfSale === 4 && query.number <= LAST_NUMBER
      ? { ...invoice(query.number), ...(query.number === 39 ? { result: 'R' } : {}) }
      : null,
  );
  onTestFinished(() => {
    vi.mocked(gateway.getVoucher).mockImplementation(async (query) =>
      query.arcaType === 19 && query.pointOfSale === 4 && query.number <= LAST_NUMBER ? invoice(query.number) : null,
    );
  });
}

describe.each(KINDS)('nota E ($command) con el selector de las notas A, B y C', ({ command, kind }) => {
  it('elige la factura E de la lista de las últimas, con "Cargar más" y "Ingresar el número a mano"', async () => {
    script = createScript([
      [/^¿Sobre qué factura de exportación E\?/, '00004-00000039'],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('500'),
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createSession(), kind);

    expect(pickerChoices()).toEqual(
      expect.arrayContaining([
        expect.stringContaining('00004-00000040'),
        expect.stringContaining('Cargar más'),
        expect.stringContaining('Ingresar el número a mano'),
      ]),
    );
    expect(printed()).toContain(`arcli ${command} --ar 39 --apv 4 --item 'Según detalle|1|500' --testing --emitir`);
  });

  it('sin facturas E en el punto de venta, el mismo aviso que las notas A, B y C', async () => {
    vi.mocked(gateway.getLastVoucherNumber).mockImplementation(async () => 0);
    script = createScript([[/^¿Sobre qué factura de exportación E\?/, BACK]]);

    await runExportNoteFlow(createSession(), kind);

    expect(printed()).toContain(stripAnsi(formatEmptyVoucherList(EXPORT_VOUCHER_KIND, 4)));
  });

  it('con un número que no existe, el mismo aviso que las notas A, B y C, y vuelve a la lista', async () => {
    script = createScript([
      [/^¿Sobre qué factura de exportación E\?/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '99'],
      [/^¿Sobre qué factura de exportación E\?/, BACK],
    ]);

    await runExportNoteFlow(createSession(), kind);

    expect(printed()).toContain('No existe la factura de exportación E N° 00004-00000099.');
    expect(printed()).not.toContain('ARCA no tiene');
  });

  it('con una factura E que la nota no puede ajustar, dice por qué y se elige otra sin volver a consultar ARCA', async () => {
    rejectInvoice39();
    script = createScript([
      [/^¿Sobre qué factura de exportación E\?/, '00004-00000039'],
      [/^¿Sobre qué factura de exportación E\?/, '00004-00000040'],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('500'),
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createSession(), kind);

    expect(printed().replace(/\s+/g, ' ')).toContain('no está autorizada en ARCA');
    expect(printed()).toContain(`arcli ${command} --ar 40 --apv 4 --item 'Según detalle|1|500' --testing --emitir`);
    // La lista se cargó una vez: el último número de las facturas E y cada factura de la tanda, sin repetir ninguna.
    expect(vi.mocked(gateway.getLastVoucherNumber).mock.calls.filter(([arcaType]) => arcaType === 19)).toHaveLength(1);

    const asked = vi.mocked(gateway.getVoucher).mock.calls.map(([query]) => query.number);

    expect(new Set(asked).size).toBe(asked.length);
  });
  it('Esc en la lista después del aviso vuelve sin seguir con la nota', async () => {
    rejectInvoice39();
    script = createScript([
      [/^¿Sobre qué factura de exportación E\?/, '00004-00000039'],
      [/^¿Sobre qué factura de exportación E\?/, BACK],
    ]);

    await runExportNoteFlow(createSession(), kind);

    expect(printed().replace(/\s+/g, ' ')).toContain('no está autorizada en ARCA');
    expect(script.chooseStep.mock.calls[1]?.[2]).toMatchObject({ number: 39 });
    expect(printed()).not.toContain(`arcli ${command}`);
  });

  it('una factura E ingresada a mano que no sirve: dice por qué y vuelve con "a mano" marcado y el número escrito', async () => {
    rejectInvoice39();
    script = createScript([
      [/^¿Sobre qué factura de exportación E\?/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '39'],
      [/^¿Sobre qué factura de exportación E\?/, BACK],
    ]);

    await runExportNoteFlow(createSession(), kind);

    expect(printed().replace(/\s+/g, ' ')).toContain('no está autorizada en ARCA');
    expect(script.chooseStep.mock.calls[1]?.[2]).toBe('a-mano');
  });
});
