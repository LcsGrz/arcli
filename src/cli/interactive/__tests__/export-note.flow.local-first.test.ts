import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExportGateway } from '../../../modules/export/export.gateway';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { runExportNoteFlow } from '../export-note.flow';

import {
  arcaHistory,
  createLocalFirstSession,
  localData,
  storedExportVoucher,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, noteExportItem } from './script';

/*
 * LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Notas; criterio 5 del brief): en la nota E el número del asociado
 * se escribe a mano y se consulta una vez; mirar la base y después verificar serían las mismas llamadas. Así que sigue
 * yendo directo a ARCA, como hoy, también en producción y con el asociado guardado, y lo traído se guarda.
 */

let script = createScript([]);

/** La factura E de servicios del punto de venta 4, número 1, como la tiene ARCA. */
const INVOICE: ExportIssuedVoucher = {
  activities: [620100],
  arcaType: 19,
  cae: '76443017205075',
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
  authorize: vi.fn(),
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
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(args[0], args[1]),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
    script.chooseStep(message, [
      { name: yesLabel, value: true },
      { name: noLabel, value: false },
    ]),
  editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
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
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);

const terminal = useTerminalCapture();

/** Una ND E en dólares sobre la factura E 1 del punto de venta 4, hasta la vista previa, sin emitir. */
const DEBIT_NOTE = [
  [/Punto de venta de la factura E/, '4'],
  [/Número de la factura E/, '1'],
  [/En qué moneda va la nota/, 'En USD'],
  ...noteExportItem('5.000'),
  [/Agregamos algún opcional/, []],
  [/Emitimos/, 'No, dejar sin emitir'],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

describe('nota E en producción (LIBRO-1 PR 3b)', () => {
  it('con el asociado guardado, lo sigue pidiendo a ARCA directo, una vez', async () => {
    localData.store = () => memoryVoucherRecordStore([storedExportVoucher({ ...INVOICE, total: 999 })]);
    script = createScript(DEBIT_NOTE);

    await runExportNoteFlow(createLocalFirstSession('produccion', arcaHistory([]), { pointOfSale: 4 }), 'debito');

    expect(gateway.getVoucher).toHaveBeenCalledWith({ arcaType: 19, number: 1, pointOfSale: 4 });
    expect(terminal.text()).toContain('arcli nde -m 5000 --ar 1 --apv 4');
    // Lo que se muestra del asociado es lo de ARCA, no lo guardado.
    expect(terminal.text()).not.toContain('999');
  });

  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails('lo traído de ARCA se guarda', async () => {
    const store = memoryVoucherRecordStore();

    localData.store = () => store;
    script = createScript(DEBIT_NOTE);

    await runExportNoteFlow(createLocalFirstSession('produccion', arcaHistory([]), { pointOfSale: 4 }), 'debito');

    expect(store.saved).toContainEqual(
      expect.objectContaining({ cae: INVOICE.cae, fuente: 'arca', numero: 1, puntoVenta: 4, tipo: 19 }),
    );
  });

  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails('en testing también lo guarda', async () => {
    const store = memoryVoucherRecordStore();

    localData.store = () => store;
    script = createScript(DEBIT_NOTE);

    await runExportNoteFlow(createLocalFirstSession('testing', arcaHistory([]), { pointOfSale: 4 }), 'debito');

    expect(gateway.getVoucher).toHaveBeenCalledOnce();
    expect(store.saved).toContainEqual(expect.objectContaining({ cae: INVOICE.cae, fuente: 'arca', numero: 1 }));
  });
});
