import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExportGateway } from '../../../modules/export/export.gateway';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { LocalDataError } from '../../../modules/local-data/local-data-error';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { LOCAL_RECORDS_BUSY_TEXT } from '../../local-records';
import { runExportNoteFlow } from '../export-note.flow';

import { resetSpinners, spinnerTexts } from './fake-ora';
import {
  arcaHistory,
  createLocalFirstSession,
  localData,
  storedEmittedExportVoucher,
  storedExportVoucher,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, KEEP_EXPORT_ITEMS, noteExportItem } from './script';

/*
 * LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Notas; criterio 5 del brief): el asociado de la nota E sale
 * siempre de ARCA, también en producción y con el asociado guardado, y lo traído se guarda. Desde que se elige con el
 * selector de las notas A, B y C, el selector va a ARCA sin mirar la base (`arcaOnly`); estos guiones lo ingresan a mano.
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
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(args[0], args[1]),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
    script.chooseStep(message, [
      { name: yesLabel, value: true },
      { name: noLabel, value: false },
    ]),
  editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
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
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());

const terminal = useTerminalCapture();

/** Una ND E en dólares sobre la factura E 1 del punto de venta 4, hasta la vista previa, sin emitir. */
const DEBIT_NOTE = [
  [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
  [/^Punto de venta:/, '4'],
  [/^Número:/, '1'],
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

    expect(gateway.getVoucher).toHaveBeenCalledOnce();
    expect(gateway.getVoucher).toHaveBeenCalledWith({ arcaType: 19, number: 1, pointOfSale: 4 });
    expect(terminal.text()).toContain("arcli nde --ar 1 --apv 4 --item 'Según detalle|1|5000'");
    // Lo que se muestra del asociado es lo de ARCA, no lo guardado.
    expect(terminal.text()).not.toContain('999');
  });

  it('lo traído de ARCA se guarda', async () => {
    const store = memoryVoucherRecordStore();

    localData.store = () => store;
    script = createScript(DEBIT_NOTE);

    await runExportNoteFlow(createLocalFirstSession('produccion', arcaHistory([]), { pointOfSale: 4 }), 'debito');

    expect(store.saved).toContainEqual(
      expect.objectContaining({ cae: INVOICE.cae, fuente: 'arca', numero: 1, puntoVenta: 4, tipo: 19 }),
    );
  });

  it('en testing también lo guarda', async () => {
    const store = memoryVoucherRecordStore();

    localData.store = () => store;
    script = createScript(DEBIT_NOTE);

    await runExportNoteFlow(createLocalFirstSession('testing', arcaHistory([]), { pointOfSale: 4 }), 'debito');

    expect(gateway.getVoucher).toHaveBeenCalledOnce();
    expect(store.saved).toContainEqual(expect.objectContaining({ cae: INVOICE.cae, fuente: 'arca', numero: 1 }));
  });
});

/*
 * Revisión de mutantes de LIBRO-1 PR 3b: lo que pasa al guardar el asociado traído para la nota E se avisa como en las
 * demás consultas del asistente (el panel "Datos locales"), y si la base está tomada, el spinner lo dice.
 */
describe('nota E en producción: lo que pasa al guardar el asociado', () => {
  const session = () => createLocalFirstSession('produccion', arcaHistory([]), { pointOfSale: 4 });

  it('si no se puede guardar, sigue con lo de ARCA y lo avisa en el panel "Datos locales"', async () => {
    localData.store = () =>
      memoryVoucherRecordStore([], { save: new LocalDataError('read-only', 'base falsa: read-only') });
    script = createScript(DEBIT_NOTE);

    await runExportNoteFlow(session(), 'debito');

    expect(terminal.text()).toMatch(/Datos locales .*Lo que trajo ARCA no se pudo guardar en esta computadora/i);
    expect(terminal.text()).toContain("arcli nde --ar 1 --apv 4 --item 'Según detalle|1|5000'");
  });

  it('si la base lo tenía con otro CAE, avisa cuál vale', async () => {
    const records = memoryVoucherRecordStore();

    localData.store = () => ({
      ...records,
      save: async () => ({ kind: 'replaced', previousCae: '76443017209999' }) as const,
    });
    script = createScript(DEBIT_NOTE);

    await runExportNoteFlow(session(), 'debito');

    expect(terminal.text()).toContain(
      `ese número ya estaba guardado con otro CAE (76443017209999). Vale el que dio ARCA (${INVOICE.cae})`,
    );
  });

  describe('con spinner', () => {
    const tty = { columns: process.stderr.columns, isTTY: process.stderr.isTTY };

    beforeEach(() => {
      resetSpinners();
      // El spinner sale solo si stderr, donde escribe, es una terminal con ancho conocido.
      Object.assign(process.stderr, { columns: 100, isTTY: true });
    });

    afterEach(() => {
      Object.assign(process.stderr, tty);
    });

    it('con la base tomada por otro ARCLI al guardar, el texto de espera de la base', async () => {
      const records = memoryVoucherRecordStore();

      localData.store = (options) => ({
        ...records,
        save: async (record: VoucherRecord) => {
          options.onWaiting?.();
          await new Promise((resolve) => setTimeout(resolve, 20));

          return records.save(record);
        },
      });
      script = createScript(DEBIT_NOTE);

      await runExportNoteFlow(session(), 'debito');

      expect(spinnerTexts()).toContain(LOCAL_RECORDS_BUSY_TEXT);
    });
  });

  describe('los textos que ARCA guardó con ¿ (testing, 22/12/2026)', () => {
    const [toList, pointOfSale, number, currency] = DEBIT_NOTE;
    // Con Enter en el ítem del asociado: su descripción va a la nota.
    const NOTE = [toList, pointOfSale, number, currency, ...KEEP_EXPORT_ITEMS, ...DEBIT_NOTE.slice(-2)] as const;
    const item = { discount: 0, quantity: 1, total: 1500, unit: 7, unitPrice: 1500 };
    const sent = { ...INVOICE, clientName: 'Łódź O’Neill', items: [{ ...item, description: 'Usługa' }] };
    const fromArca = { ...sent, clientName: '¿ód¿ O¿Neill', items: [{ ...item, description: 'Us¿uga' }] };

    it.each(['testing', 'produccion'] as const)('en %s la nota toma los guardados', async (environment) => {
      localData.store = () => memoryVoucherRecordStore([storedEmittedExportVoucher(sent)]);
      vi.mocked(gateway.getVoucher).mockResolvedValueOnce(fromArca);
      script = createScript(NOTE);

      await runExportNoteFlow(createLocalFirstSession(environment, arcaHistory([]), { pointOfSale: 4 }), 'debito');

      expect(terminal.text()).toContain("a Łódź O'Neill, por");
      expect(terminal.text()).toContain("--item 'Usługa|1|1500'");
      expect(terminal.text()).toContain('"Ł" y "ź" en el nombre del receptor; "ł" en la descripción del ítem');
      expect(terminal.text()).not.toContain('Us¿uga');
    });

    it('sin guardar, avisa de los de ARCA sin nombrar opciones', async () => {
      localData.store = () => memoryVoucherRecordStore();
      vi.mocked(gateway.getVoucher).mockResolvedValueOnce(fromArca);
      script = createScript(NOTE);

      await runExportNoteFlow(createLocalFirstSession('testing', arcaHistory([]), { pointOfSale: 4 }), 'debito');

      expect(terminal.text()).toContain(
        'el nombre del receptor ("¿ód¿ O¿Neill") y la descripción del ítem ("Us¿uga"): ARCA puede haber cambiado letras por "¿". Fijate si falta alguna antes de emitir.',
      );
      expect(terminal.text()).not.toContain('--receptor-nombre');
    });
  });
});
