import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExportIssuedVoucher, ExportVoucherQuery } from '../../../modules/export/export.types';
import { BACK } from '../../../modules/interactive/wizard';
import { LocalDataError, type LocalDataErrorReason } from '../../../modules/local-data/local-data-error';
import type { SaveOutcome, VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { at } from '../../../testing/indices';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { LOCAL_RECORDS_BUSY_TEXT, LOCAL_RECORDS_WAITING_TEXT } from '../../local-records';
import { promptCancellation } from '../../prompt-cancellation';
import { runHistoryFlow } from '../history.flow';
import { finishPageSaves } from '../page-saves';

import { resetSpinners, spinnerTexts } from './fake-ora';
import {
  ANY_LEGEND,
  arcaHistory,
  createLocalFirstSession,
  issuedInvoice,
  legendFor,
  localData,
  SAVED_LEGEND,
  storedExportVoucher,
  storedInvoice,
  textsOf,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, onlyChoices } from './script';

/*
 * LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Pantallas; criterios 1, 2 y 6 del brief): Consultas > Mis
 * comprobantes mira primero lo guardado en esta computadora. En producción, a ARCA se le pide el último número y solo
 * lo que falta; lo traído se guarda; bajo la lista, la leyenda de `ultimos` con lo acumulado; el detalle de uno guardado
 * lleva el pie de `consultar`. En testing todo va a ARCA, como hoy, pero lo traído se guarda. La base nunca hace fallar
 * la consulta: cae a ARCA con el panel "Datos locales".
 */

/** Después del detalle de un A, B o C con CAE. */
const PDF_QUESTION = /¿Qué hacemos con este comprobante/;
const NO_PDF = 'No';

let script = createScript([]);

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  // La pregunta del PDF consume el guion sin contar como una lista (`listTexts` mira las llamadas a `chooseStep`).
  chooseOne: async (message: string) => ((await script.askTextStep(message)) === 'Generar el PDF' ? 'pdf' : 'no'),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
    script.chooseStepWhileLoading(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());

/** La factura E de servicios de testing, en el punto de venta 4, y la siguiente. */
const EXPORT_INVOICE: ExportIssuedVoucher = {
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
const EXPORT_VOUCHERS = [EXPORT_INVOICE, { ...EXPORT_INVOICE, cae: '76443017205076', number: 2, total: 2500 }];

const exportGateway = {
  getLastVoucherNumber: vi.fn(async () => EXPORT_VOUCHERS.length),
  getVoucher: vi.fn(
    async (query: ExportVoucherQuery) =>
      EXPORT_VOUCHERS.find((voucher) => voucher.arcaType === query.arcaType && voucher.number === query.number) ?? null,
  ),
};

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return exportGateway;
    }
  },
}));

const terminal = useTerminalCapture();

/** Las facturas C 1 a 6 del punto de venta 3 en ARCA; la 5 y la 3 también guardadas. */
const INVOICES = [1, 2, 3, 4, 5, 6].map((number) => issuedInvoice(number));
const SAVED = [storedInvoice(at(INVOICES, 4)), storedInvoice(at(INVOICES, 2))];

/** Los números que se le pidieron a ARCA, en orden. */
const askedToArca = (gateway: ReturnType<typeof arcaHistory>) =>
  gateway.getVoucher.mock.calls.map(([number]) => number);

/** Lo que mostró la lista la vez `call` (empieza en 1: la 0 es el tipo de comprobante). */
const listTexts = (call: number) => textsOf(script.chooseStep.mock.calls[call]);

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

describe('Mis comprobantes A, B y C en producción (LIBRO-1 PR 3b)', () => {
  it('pide a ARCA el último número y solo los que no están guardados, y guarda lo traído', async () => {
    const store = memoryVoucherRecordStore(SAVED);
    const gateway = arcaHistory(INVOICES);

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', gateway));

    expect(gateway.getLastNumber).toHaveBeenCalledOnce();
    expect(askedToArca(gateway)).toEqual([6, 4, 2, 1]);
    expect(store.saved.map((record) => record.numero)).toEqual([6, 4, 2, 1]);
    // Las seis en la lista, de la más nueva a la más vieja (el número solo es el `short` de cada opción; la fila también
    // lo lleva).
    expect(listTexts(1).filter((text) => /^00003-0000000[1-6]$/.test(text))).toEqual([
      '00003-00000006',
      '00003-00000005',
      '00003-00000004',
      '00003-00000003',
      '00003-00000002',
      '00003-00000001',
    ]);
  });

  it('bajo la lista, la leyenda de `ultimos` con cuántos trajo de ARCA y guardó', async () => {
    localData.store = () => memoryVoucherRecordStore(SAVED);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES)));

    expect(listTexts(1)).toContainEqual(expect.stringContaining(legendFor(4)));
  });

  it('si todo salió de lo guardado, sin leyenda', async () => {
    localData.store = () => memoryVoucherRecordStore(INVOICES.map((invoice) => storedInvoice(invoice)));
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES)));

    expect(listTexts(1).join('\n')).not.toMatch(ANY_LEGEND);
  });

  it('con "Cargar más", la leyenda suma las dos tandas y la segunda tampoco pide lo guardado', async () => {
    const gateway = arcaHistory(INVOICES);

    localData.store = () => memoryVoucherRecordStore(SAVED);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Cargar más'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', gateway, { config: { filasPorLista: 3 } }));

    expect(listTexts(1)).toContainEqual(expect.stringContaining(legendFor(2)));
    expect(listTexts(2)).toContainEqual(expect.stringContaining(legendFor(4)));
    expect(askedToArca(gateway)).toEqual([6, 4, 2, 1]);
    // "Cargar más" no vuelve a pedir el último número.
    expect(gateway.getLastNumber).toHaveBeenCalledOnce();
  });

  it('una tanda de "Cargar más" descartada (se eligió otro antes) igual suma a la leyenda lo que guardó', async () => {
    const store = memoryVoucherRecordStore(SAVED);

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Cargar más'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura C querés ver/, BACK],
    ]);
    // Mientras carga, se elige la 6: la tanda llega y se guarda, pero no se muestra.
    script.chooseStepWhileLoading.mockImplementationOnce(async (_message, choices, _default, _size, loading) => {
      await loading;

      const sixth = onlyChoices(choices).find((choice) => String(choice.name).includes('00003-00000006'));

      // El mock del guion solo conoce `loaded`; el prompt real también contesta `answer`.
      return { answer: sixth?.value } as never;
    });

    await runHistoryFlow(
      createLocalFirstSession('produccion', arcaHistory(INVOICES), { config: { filasPorLista: 3 } }),
    );

    expect(store.saved.map((record) => record.numero)).toEqual([6, 4, 2, 1]);
    expect(listTexts(1)).toContainEqual(expect.stringContaining(legendFor(2)));
    expect(listTexts(2)).toContainEqual(expect.stringContaining(legendFor(4)));
  });

  it('el detalle de uno guardado lleva el pie "Guardado en esta computadora el …"', async () => {
    localData.store = () => memoryVoucherRecordStore(SAVED);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, '00003-00000005'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES)));

    expect(terminal.text()).toContain('00003-00000005');
    expect(terminal.text()).toContain(at(INVOICES, 4).cae);
    expect(terminal.text()).toContain(SAVED_LEGEND);
  });

  it('el detalle de uno traído de ARCA no lleva el pie', async () => {
    localData.store = () => memoryVoucherRecordStore(SAVED);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, '00003-00000006'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES)));

    expect(terminal.text()).toContain(at(INVOICES, 5).cae);
    expect(terminal.text()).not.toContain('Guardado en esta computadora');
  });

  it('a mano, uno guardado sale de la base, sin pedirlo a ARCA, y con el pie', async () => {
    const gateway = arcaHistory(INVOICES);

    localData.store = () => memoryVoucherRecordStore(SAVED);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/^Número/, '3'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', gateway, { config: { filasPorLista: 1 } }));

    // La lista pidió solo la 6; la 3, ingresada a mano, salió de la base.
    expect(askedToArca(gateway)).toEqual([6]);
    expect(terminal.text()).toContain(at(INVOICES, 2).cae);
    expect(terminal.text()).toContain(SAVED_LEGEND);
  });

  it('a mano, uno que no existe sigue diciendo que no existe', async () => {
    localData.store = () => memoryVoucherRecordStore(SAVED);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/^Número/, '9'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES)));

    expect(terminal.text()).toContain('No existe la factura C N° 00003-00000009.');
  });

  it.each(['produccion', 'testing'] as const)(
    'a mano, uno guardado sin el detalle que ARCA no da: lo dice y dónde se ve (%s)',
    async (environment) => {
      localData.store = () =>
        memoryVoucherRecordStore([{ ...storedInvoice(issuedInvoice(9)), detalleCompleto: false, fuente: 'importado' }]);
      script = createScript([
        [/Qué comprobantes querés consultar/, 'Factura C'],
        [/Qué factura C querés ver/, 'Ingresar el número a mano'],
        [/Punto de venta/, '3'],
        [/^Número/, '9'],
        [/Qué factura C querés ver/, BACK],
      ]);

      await runHistoryFlow(createLocalFirstSession(environment, arcaHistory(INVOICES)));

      expect(terminal.text()).toContain(
        'La factura C N° 00003-00000009 está guardada en esta computadora, pero ARCA no da su detalle.',
      );
      expect(terminal.text()).toContain('"Comprobantes de un período"');
      expect(terminal.text()).not.toContain('No existe');
    },
  );

  // Revisión de LIBRO-1 PR 3b (hallazgo 3): lo que pasó con la base se avisa también si no existe.
  it('a mano, con la base dañada y uno que no existe: el panel "Datos locales" y que no existe', async () => {
    localData.store = () =>
      memoryVoucherRecordStore(SAVED, { findByNumber: new LocalDataError('damaged', 'base falsa: damaged') });
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/^Número/, '9'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES)));

    expect(terminal.text()).toMatch(/Datos locales .*la base está dañada/i);
    expect(terminal.text()).toContain('No existe la factura C N° 00003-00000009.');
  });
});

describe('Mis comprobantes E en producción (LIBRO-1 PR 3b)', () => {
  it('a mano, una guardada sin el detalle que ARCA no da: lo dice', async () => {
    localData.store = () =>
      memoryVoucherRecordStore([
        { ...storedExportVoucher({ ...EXPORT_INVOICE, number: 9 }), detalleCompleto: false, fuente: 'importado' },
      ]);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, 'Ingresar el número a mano'],
      [/Punto de venta/, '4'],
      [/^Número/, '9'],
      [/Qué factura de exportación E querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory([]), { pointOfSale: 4 }));

    expect(terminal.text()).toContain(
      'La factura de exportación E N° 00004-00000009 está guardada en esta computadora, pero ARCA no da su detalle.',
    );
  });

  it('pide a ARCA solo la que no está guardada, la guarda y muestra la leyenda', async () => {
    const store = memoryVoucherRecordStore([storedExportVoucher(EXPORT_INVOICE)]);

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory([]), { pointOfSale: 4 }));

    expect(exportGateway.getLastVoucherNumber).toHaveBeenCalledWith(19, 4);
    expect(exportGateway.getVoucher.mock.calls).toEqual([[{ arcaType: 19, number: 2, pointOfSale: 4 }]]);
    expect(store.saved.map((record) => record.numero)).toEqual([2]);
    expect(listTexts(1)).toContainEqual(expect.stringContaining(legendFor(1)));
  });

  it('el detalle de la guardada es el de siempre, con el pie', async () => {
    localData.store = () => memoryVoucherRecordStore([storedExportVoucher(EXPORT_INVOICE)]);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, '00004-00000001'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura de exportación E querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory([]), { pointOfSale: 4 }));

    expect(terminal.text()).toContain('FACTURA DE EXPORTACIÓN E');
    expect(terminal.text()).toContain('123 Main St, Miami, FL');
    expect(terminal.text()).toContain(EXPORT_INVOICE.cae);
    expect(terminal.text()).toContain(SAVED_LEGEND);
  });
});

describe('Mis comprobantes en testing (LIBRO-1 PR 3b, decisión 10)', () => {
  it('todo va a ARCA, sin leer la base, pero lo traído se guarda', async () => {
    const store = memoryVoucherRecordStore(SAVED);
    const gateway = arcaHistory(INVOICES);

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, '00003-00000005'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('testing', gateway));

    expect(askedToArca(gateway)).toEqual([6, 5, 4, 3, 2, 1]);
    expect(store.calls).not.toContain('findByNumbers');
    expect(store.calls).not.toContain('findByNumber');
    expect(store.saved.map((record) => record.numero)).toEqual([6, 5, 4, 3, 2, 1]);
  });

  it('la leyenda cuenta lo traído y guardado, todo; el detalle, sin pie', async () => {
    localData.store = () => memoryVoucherRecordStore(SAVED);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, '00003-00000005'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('testing', arcaHistory(INVOICES)));

    expect(listTexts(1)).toContainEqual(expect.stringContaining(legendFor(6)));
    expect(terminal.text()).not.toContain('Guardado en esta computadora');
  });

  it('sin base para guardar, sin leyenda', async () => {
    localData.store = () => memoryVoucherRecordStore(SAVED, { saveAll: new LocalDataError('damaged', 'falsa') });
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('testing', arcaHistory(INVOICES)));

    expect(listTexts(1).join('\n')).not.toMatch(ANY_LEGEND);
  });

  it('la E también: todo a ARCA y lo traído se guarda', async () => {
    const store = memoryVoucherRecordStore([storedExportVoucher(EXPORT_INVOICE)]);

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('testing', arcaHistory([]), { pointOfSale: 4 }));

    expect(exportGateway.getVoucher).toHaveBeenCalledTimes(2);
    expect(store.calls).not.toContain('findByNumbers');
    expect(store.saved.map((record) => record.numero)).toEqual([2, 1]);
  });
});

describe('la base no hace fallar Mis comprobantes (LIBRO-1 PR 3b)', () => {
  it.each<LocalDataErrorReason>(['damaged', 'read-only', 'newer-version'])(
    'si leerla falla (%s), la lista sale de ARCA y avisa en el panel "Datos locales"',
    async (reason) => {
      const gateway = arcaHistory(INVOICES);

      localData.store = () =>
        memoryVoucherRecordStore(SAVED, { findByNumbers: new LocalDataError(reason, `base falsa: ${reason}`) });
      script = createScript([
        [/Qué comprobantes querés consultar/, 'Factura C'],
        [/Qué factura C querés ver/, '00003-00000005'],
        [PDF_QUESTION, NO_PDF],
        [/Qué factura C querés ver/, BACK],
      ]);

      await runHistoryFlow(createLocalFirstSession('produccion', gateway));

      expect(askedToArca(gateway)).toEqual([6, 5, 4, 3, 2, 1]);
      expect(terminal.text()).toContain(at(INVOICES, 4).cae);
      // El título del panel va en mayúsculas.
      expect(terminal.text()).toMatch(/Datos locales/i);
      expect(terminal.text()).not.toContain('Guardado en esta computadora');
    },
  );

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

    /** ARCA que tarda un poco en dar el último número: el spinner llega a aparecer. */
    function slowHistory() {
      const gateway = arcaHistory(INVOICES);

      gateway.getLastNumber.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));

        return 6;
      });

      return gateway;
    }

    it('dice "Buscando comprobantes...", no "Buscando en ARCA..."', async () => {
      localData.store = () => memoryVoucherRecordStore(SAVED);
      script = createScript([
        [/Qué comprobantes querés consultar/, 'Factura C'],
        [/Qué factura C querés ver/, BACK],
      ]);

      await runHistoryFlow(createLocalFirstSession('produccion', slowHistory()));

      expect(spinnerTexts()).toContain('Buscando comprobantes...');
      expect(spinnerTexts()).not.toContain('Buscando en ARCA...');
    });

    it('con la base tomada por otro ARCLI, el texto de espera de `consultar` y `ultimos`', async () => {
      const store = memoryVoucherRecordStore(SAVED);
      const read = store.findByNumbers.bind(store);

      localData.store = (options) => ({
        ...store,
        findByNumbers: async (...args) => {
          options.onWaiting?.();
          await new Promise((resolve) => setTimeout(resolve, 20));

          return read(...args);
        },
      });
      script = createScript([
        [/Qué comprobantes querés consultar/, 'Factura C'],
        [/Qué factura C querés ver/, BACK],
      ]);

      await runHistoryFlow(createLocalFirstSession('produccion', slowHistory()));

      expect(spinnerTexts()).toContain(LOCAL_RECORDS_BUSY_TEXT);
    });

    // Revisión de mutantes de LIBRO-1 PR 3b: "solo aparece si tarda" (diseño, Spinner). El del último número sale
    // siempre: ese va a ARCA.
    it('lo que contesta la base no muestra el spinner: ni la lista ni el ingresado a mano', async () => {
      localData.store = () => memoryVoucherRecordStore(INVOICES.map((invoice) => storedInvoice(invoice)));
      script = createScript([
        [/Qué comprobantes querés consultar/, 'Factura C'],
        [/Qué factura C querés ver/, 'Ingresar el número a mano'],
        [/Punto de venta/, '3'],
        [/^Número/, '3'],
        [PDF_QUESTION, NO_PDF],
        [/Qué factura C querés ver/, BACK],
      ]);

      await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES)));

      expect(terminal.text()).toContain(at(INVOICES, 2).cae);
      expect(spinnerTexts()).toEqual(['Buscando comprobantes...']);
    });
  });
});

/*
 * Revisión de mutantes de LIBRO-1 PR 3b: lo que el selector hace con la base y que ningún test fijaba (el ingresado a
 * mano que la base no pudo leer, el de la E, los avisos de lo guardado con otro CAE y el último número registrado).
 */
describe('Mis comprobantes en producción: lo que el selector deja en la base y avisa', () => {
  /** La base de `records` que contesta `outcome` a cada uno que guarda (uno solo o en lote). */
  function savingAs(records: ReturnType<typeof memoryVoucherRecordStore>, outcome: SaveOutcome) {
    return {
      ...records,
      save: async (record: VoucherRecord) => {
        await records.save(record);

        return outcome;
      },
      saveAll: async (list: readonly VoucherRecord[]) => {
        await records.saveAll(list);

        return list.map(() => outcome);
      },
    };
  }

  it('a mano, si la base no se pudo leer y ARCA lo tiene: el detalle y el panel "Datos locales"', async () => {
    const gateway = arcaHistory(INVOICES);

    localData.store = () =>
      memoryVoucherRecordStore(SAVED, { findByNumber: new LocalDataError('damaged', 'base falsa: damaged') });
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/^Número/, '3'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', gateway, { config: { filasPorLista: 1 } }));

    expect(askedToArca(gateway)).toEqual([6, 3]);
    expect(terminal.text()).toContain(at(INVOICES, 2).cae);
    expect(terminal.text()).toMatch(/Datos locales .*la base está dañada/i);
  });

  it('una E ingresada a mano sale de la base, con el detalle y el pie', async () => {
    localData.store = () => memoryVoucherRecordStore([storedExportVoucher(EXPORT_INVOICE)]);
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, 'Ingresar el número a mano'],
      [/Punto de venta/, '4'],
      [/^Número/, '1'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura de exportación E querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory([]), { pointOfSale: 4 }));

    expect(terminal.text()).not.toContain('No existe');
    expect(terminal.text()).toContain('123 Main St, Miami, FL');
    expect(terminal.text()).toContain(SAVED_LEGEND);
  });

  it('lo traído para la lista con un CAE ya guardado en otro número: lo avisa', async () => {
    const saved = { numero: 9, puntoVenta: 3, tipo: 11 };

    localData.store = () => savingAs(memoryVoucherRecordStore(), { kind: 'cae-on-other-number', saved });
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(
      createLocalFirstSession('produccion', arcaHistory(INVOICES), { config: { filasPorLista: 1 } }),
    );

    expect(terminal.text()).toContain(
      `El CAE ${at(INVOICES, 5).cae} de fc 6 del punto de venta 3 ya estaba guardado con el número 9 del punto de venta 3`,
    );
  });

  it('a mano, lo traído de ARCA con otro CAE en la base: avisa cuál vale', async () => {
    localData.store = () => savingAs(memoryVoucherRecordStore(), { kind: 'replaced', previousCae: '76000000009999' });
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Ingresar el número a mano'],
      [/Punto de venta/, '3'],
      [/^Número/, '3'],
      [PDF_QUESTION, NO_PDF],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(
      createLocalFirstSession('produccion', arcaHistory(INVOICES), { config: { filasPorLista: 1 } }),
    );

    expect(terminal.text()).toContain(
      `ese número ya estaba guardado con otro CAE (76000000009999). Vale el que dio ARCA (${at(INVOICES, 2).cae})`,
    );
  });

  it('la primera tanda registra el último número de ARCA; "Cargar más" no', async () => {
    const store = memoryVoucherRecordStore(SAVED);

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Cargar más'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(
      createLocalFirstSession('produccion', arcaHistory(INVOICES), { config: { filasPorLista: 3 } }),
    );

    expect(store.calls.filter((call) => call === 'recordLastNumber')).toHaveLength(1);
  });
});

/*
 * "Cargar más" con la base tomada por otro ARCLI: la página nueva se ve sin esperar a que se guarde lo traído de ARCA;
 * cuando el guardado termina, la lista se redibuja con la leyenda y, si falló, el aviso de siempre. Al salir del
 * selector (también con Ctrl+C) no se lo espera: sigue guardando y lo que pasó se avisa en la próxima pantalla.
 */
describe('"Cargar más" no espera el guardado de lo traído', () => {
  afterEach(async () => {
    // Que un guardado pendiente no avise en el test siguiente.
    await finishPageSaves();
  });

  /** Corre `run` en una terminal con ancho conocido, donde sale el spinner. */
  async function withSpinners<T>(run: () => Promise<T>): Promise<T> {
    const tty = { columns: process.stderr.columns, isTTY: process.stderr.isTTY };

    resetSpinners();
    Object.assign(process.stderr, { columns: 100, isTTY: true });

    try {
      return await run();
    } finally {
      Object.assign(process.stderr, tty);
    }
  }

  const PAGE_SAVE_FAILED = 'Las facturas C del punto de venta 3 (producción) que trajo ARCA no se pudieron guardar';

  /**
   * La base de `SAVED` cuyo guardado de "Cargar más" (el segundo `saveAll`) espera a `release` y, con `failure`, falla.
   * Por las dudas se suelta solo a los 300 ms: sin el arreglo, la página espera al guardado y nadie la soltaría.
   */
  function gatedPageSave(failure?: Error) {
    const records = memoryVoucherRecordStore(SAVED);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let saves = 0;
    const store = {
      ...records,
      saveAll: async (list: readonly VoucherRecord[]) => {
        saves += 1;

        if (saves > 1) {
          setTimeout(release, 300);
          await gate;

          if (failure) {
            throw failure;
          }
        }

        return records.saveAll(list);
      },
    };

    return { records, release: () => release(), store };
  }

  it('la página nueva se ve antes de que termine de guardar; al terminar, la leyenda suma', async () => {
    const { records, release, store } = gatedPageSave();
    let drawnWhileSaving: string[] = [];
    let savedWhileDrawn: number[] = [];

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Cargar más'],
      [/Qué factura C querés ver/, BACK],
    ]);
    script.chooseStepWhileLoading.mockImplementation(async (...args) => {
      // La segunda vez es la lista con la página nueva, mientras se guarda.
      if (script.chooseStepWhileLoading.mock.calls.length === 2) {
        drawnWhileSaving = textsOf(args.slice(0, 2));
        savedWhileDrawn = records.saved.map((record) => record.numero);
        release();
      }

      return { loaded: await args[4] };
    });

    await runHistoryFlow(
      createLocalFirstSession('produccion', arcaHistory(INVOICES), { config: { filasPorLista: 3 } }),
    );

    expect(drawnWhileSaving).toEqual(expect.arrayContaining(['00003-00000002', '00003-00000001']));
    expect(drawnWhileSaving).toContainEqual(expect.stringContaining(legendFor(2)));
    expect(savedWhileDrawn).toEqual([6, 4]);
    expect(listTexts(2)).toContainEqual(expect.stringContaining(legendFor(4)));
    expect(records.saved.map((record) => record.numero)).toEqual([6, 4, 2, 1]);
  });

  it('si guardar falla después de mostrar la página, el aviso de siempre y la leyenda no suma', async () => {
    const { release, store } = gatedPageSave(new LocalDataError('locked', 'base falsa: locked'));

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Cargar más'],
      [/Qué factura C querés ver/, BACK],
    ]);
    script.chooseStepWhileLoading.mockImplementation(async (...args) => {
      if (script.chooseStepWhileLoading.mock.calls.length === 2) {
        release();
      }

      return { loaded: await args[4] };
    });

    await runHistoryFlow(
      createLocalFirstSession('produccion', arcaHistory(INVOICES), { config: { filasPorLista: 3 } }),
    );

    expect(script.chooseStepWhileLoading).toHaveBeenCalledTimes(2);
    expect(terminal.text()).toContain(PAGE_SAVE_FAILED);
    expect(listTexts(2)).toContainEqual(expect.stringContaining(legendFor(2)));
  });

  it('volver con el guardado pendiente no lo espera: sigue guardando y avisa en la próxima pantalla', async () => {
    const { release, store } = gatedPageSave(new LocalDataError('locked', 'base falsa: locked'));

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Cargar más'],
    ]);
    // Con la página nueva en pantalla y el guardado pendiente, se vuelve.
    script.chooseStepWhileLoading.mockImplementation(async (...args) =>
      script.chooseStepWhileLoading.mock.calls.length === 2 ? ({ answer: BACK } as never) : { loaded: await args[4] },
    );

    await withSpinners(() =>
      runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES), { config: { filasPorLista: 3 } })),
    );

    // Volvió sin esperar ni avisar todavía.
    expect(spinnerTexts()).not.toContain(LOCAL_RECORDS_WAITING_TEXT);
    expect(terminal.text()).not.toContain(PAGE_SAVE_FAILED);

    release();
    await finishPageSaves();

    expect(terminal.text()).toContain(PAGE_SAVE_FAILED);
  });

  it('Ctrl+C en la lista con el guardado pendiente vuelve enseguida, con un solo Ctrl+C, y avisa después', async () => {
    const { release, store } = gatedPageSave(new LocalDataError('locked', 'base falsa: locked'));

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Cargar más'],
    ]);
    script.chooseStepWhileLoading.mockImplementation(async (...args) => {
      if (script.chooseStepWhileLoading.mock.calls.length === 2) {
        throw promptCancellation('Ctrl+C');
      }

      return { loaded: await args[4] };
    });

    await expect(
      withSpinners(() =>
        runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(INVOICES), { config: { filasPorLista: 3 } })),
      ),
    ).rejects.toThrow('Ctrl+C');
    expect(spinnerTexts()).not.toContain(LOCAL_RECORDS_WAITING_TEXT);

    // El guardado siguió: al terminar, el aviso sale en la próxima pantalla (acá, el menú: `showUndeliveredPageSaves`).
    release();
    await finishPageSaves();

    expect(terminal.text()).toContain(PAGE_SAVE_FAILED);
  });

  it('un comprobante de ARCA que no se puede pasar a la base no traba el guardado de la próxima tanda', async () => {
    // La 4 viene con una alícuota que no es un número: su registro no se puede armar.
    const broken = INVOICES.map((invoice) =>
      invoice.number === 4 ? { ...invoice, taxes: [{ amount: 1, base: 1, id: 99, rate: Number.NaN }] } : invoice,
    );
    const store = memoryVoucherRecordStore(SAVED);

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, 'Cargar más'],
      [/Qué factura C querés ver/, 'Cargar más'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(createLocalFirstSession('produccion', arcaHistory(broken), { config: { filasPorLista: 2 } }));

    // Primera tanda 6 y 5 (guarda la 6); "Cargar más" 4 y 3 (la 4 no se puede guardar); después 2 y 1, que se guardan.
    expect(store.saved.map((record) => record.numero)).toEqual([6, 2, 1]);
    expect(terminal.text()).toContain(PAGE_SAVE_FAILED);
    expect(listTexts(3)).toContainEqual(expect.stringContaining(legendFor(3)));
  });
});
