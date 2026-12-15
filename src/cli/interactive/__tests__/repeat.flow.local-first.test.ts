import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { buildExportRepeatInput } from '../../../modules/interactive/export-repeat-input';
import { buildInvoiceInput } from '../../../modules/interactive/invoice-input';
import { runWizard } from '../../../modules/interactive/wizard';
import { LocalDataError } from '../../../modules/local-data/local-data-error';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import {
  exportIssuedVoucherFromRecord,
  issuedVoucherFromRecord,
} from '../../../modules/vouchers/voucher-record.mapping';
import { at, first } from '../../../testing/indices';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { exportRepeatSteps } from '../export-repeat.flow';
import { finishPageSaves } from '../page-saves';
import { type RepeatState, repeatSteps } from '../repeat.flow';

import {
  ANY_LEGEND,
  arcaHistory,
  createLocalFirstSession,
  issuedInvoice,
  localData,
  storedEmittedExportVoucher,
  storedEmittedInvoice,
  storedExportVoucher,
  storedInvoice,
  textsOf,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, KEEP_EXPORT_ITEMS, onlyChoices, type ScriptedAnswer } from './script';

/*
 * LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Riesgos y pruebas; criterio 3 del brief): Repetir desde un
 * comprobante guardado copia lo mismo que desde ARCA (receptor, importes, alícuota, moneda y, en la E, los ítems). En
 * producción el selector lo saca de la base sin pedirlo a ARCA; en testing, de ARCA. Sin leyenda de orígenes: en
 * Repetir importa elegir, no de dónde salió.
 *
 * Los guards "leído de la base arma lo mismo" no dependen de la implementación: fijan que el mapeo de ida y vuelta no
 * pierde nada de lo que Repetir copia, así una diferencia en el `it` es del cableado y no del mapeo.
 */

let script = createScript([]);

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof script.chooseFromFilterList>) =>
    script.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
    script.chooseStepWhileLoading(...args),
  editRowsStep: (...args: Parameters<typeof script.editRowsStep>) => script.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);

const terminal = useTerminalCapture();

const TODAY = new Date('2026-11-18T15:00:00Z');
const INITIAL: RepeatState = { advanced: { currencyCode: 'ARS', sameCurrency: false } };
const PAGE_SAVE_FAILED = 'Las facturas C del punto de venta 3 (producción) que trajo ARCA no se pudieron guardar';

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

interface AbcCase {
  readonly invoice: IssuedVoucher;
  readonly name: string;
  readonly scope: { readonly puntoVenta: number; readonly tipo: number };
  readonly steps: Steps;
}

/** Factura A a un responsable inscripto, con IVA 21 %; Factura C en dólares a consumidor final. */
const ABC_CASES: readonly AbcCase[] = [
  {
    invoice: issuedInvoice(14, {
      documentNumber: 30709965812,
      documentTypeCode: 80,
      ivaAliquots: [{ amount: 21, base: 100, id: 5 }],
      ivaAmount: 21,
      netAmount: 100,
      receiverIvaConditionCode: 1,
      serviceFrom: '20261101',
      serviceTo: '20261105',
      paymentDueDate: '20261120',
      total: 121,
    }),
    name: 'Factura A con IVA',
    scope: { puntoVenta: 3, tipo: 1 },
    steps: [
      [/comprobante querés repetir/, 'Factura A'],
      [/Cuál repetimos/, '00003-00000014'],
      [/Condición frente al IVA/, 'Responsable inscripto'],
      [/Mismo monto/, 'Sí'],
      [/Período del servicio/, 'Un solo día'],
      [/Agregamos/, []],
    ],
  },
  {
    invoice: issuedInvoice(14, {
      currency: 'DOL',
      exchangeRate: 1450.25,
      netAmount: 100,
      sameCurrency: true,
      total: 100,
    }),
    name: 'Factura C en dólares',
    scope: { puntoVenta: 3, tipo: 11 },
    steps: [
      [/comprobante querés repetir/, 'Factura C'],
      [/Cuál repetimos/, '00003-00000014'],
      [/Mismo monto/, 'Sí'],
      [/Cómo te pagan/, 'En dólares'],
      [/Período del servicio/, 'Un solo día'],
      [/Agregamos/, []],
    ],
  },
];

/** Repetir la 14 (con la 13 de ARCA al lado) en ese entorno; devuelve lo armado y qué números se pidieron a ARCA. */
async function repeatAbc(environment: ArcliEnvironment, { invoice, steps }: AbcCase) {
  const gateway = arcaHistory([issuedInvoice(13, { cae: undefined }), invoice]);
  const session = createLocalFirstSession(environment, gateway);

  script = createScript(steps);

  const state = await runWizard(repeatSteps(session, 3, TODAY), INITIAL);

  return {
    asked: gateway.getVoucher.mock.calls.map(([number]) => number),
    input: state && buildInvoiceInput(state, session.runtime),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

describe('Repetir A, B y C desde lo guardado (LIBRO-1 PR 3b)', () => {
  it.each(ABC_CASES)('$name: leído de la base, arma lo mismo que lo de ARCA (guard del mapeo)', async (example) => {
    localData.store = () => memoryVoucherRecordStore();

    const fromArca = await repeatAbc('testing', example);
    const fromRecord = await repeatAbc('testing', {
      ...example,
      invoice: issuedVoucherFromRecord(storedInvoice(example.invoice, example.scope)),
    });

    expect(fromArca.input).toBeDefined();
    expect(fromRecord.input).toEqual(fromArca.input);
  });

  it.each(ABC_CASES)('$name: en producción sale de la base, sin pedirlo a ARCA, y copia lo mismo', async (example) => {
    localData.store = () => memoryVoucherRecordStore();

    const fromArca = await repeatAbc('testing', example);

    localData.store = () => memoryVoucherRecordStore([storedInvoice(example.invoice, example.scope)]);

    const fromRecord = await repeatAbc('produccion', example);

    expect(fromRecord.asked).not.toContain(14);
    expect(fromRecord.input).toEqual(fromArca.input);
  });

  // Revisión de LIBRO-1 PR 3b: lo común en producción es lo guardado al emitir, no lo traído de ARCA.
  it.each(ABC_CASES)('$name: guardado al emitir, copia lo mismo que desde ARCA', async (example) => {
    localData.store = () => memoryVoucherRecordStore();

    const fromArca = await repeatAbc('testing', example);

    localData.store = () => memoryVoucherRecordStore([storedEmittedInvoice(example.invoice, example.scope)]);

    const fromRecord = await repeatAbc('produccion', example);

    expect(fromRecord.asked).not.toContain(14);
    expect(fromRecord.input).toEqual(fromArca.input);
  });

  it('sin leyenda de orígenes en la lista de Repetir, aunque traiga de ARCA y guarde', async () => {
    const example = first(ABC_CASES);
    const store = memoryVoucherRecordStore();

    localData.store = () => store;

    await repeatAbc('produccion', example);

    // Los de la lista vinieron de ARCA (con tipo de emisión CAE) y se guardaron: la leyenda tendría qué decir.
    expect(store.saved).not.toHaveLength(0);
    expect(textsOf(script.chooseStep.mock.calls).join('\n')).not.toMatch(ANY_LEGEND);
    expect(terminal.text()).not.toMatch(ANY_LEGEND);
  });
});

/*
 * Elegir de una tanda de "Cargar más" mientras lo traído sigue guardándose (la base tomada por otro ARCLI): Repetir
 * sigue enseguida con lo elegido, sin esperar ni descartarlo, y lo que pasó al guardar se avisa en la próxima pantalla.
 */
describe('Repetir con el guardado de "Cargar más" pendiente', () => {
  afterEach(async () => {
    await finishPageSaves();
  });

  it('lo elegido de la tanda nueva sigue enseguida y el guardado fallido se avisa después', async () => {
    const example = at(ABC_CASES, 1);

    localData.store = () => memoryVoucherRecordStore();

    const fromArca = await repeatAbc('testing', example);
    const records = memoryVoucherRecordStore();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let saves = 0;

    // El primer guardado (la primera tanda) pasa; el de "Cargar más" espera a `release` y falla.
    localData.store = () => ({
      ...records,
      saveAll: async (list) => {
        saves += 1;

        if (saves > 1) {
          await gate;
          throw new LocalDataError('locked', 'base falsa: locked');
        }

        return records.saveAll(list);
      },
    });

    const gateway = arcaHistory([issuedInvoice(15), example.invoice]);
    const session = createLocalFirstSession('produccion', gateway, { config: { filasPorLista: 1 } });

    script = createScript([
      [/comprobante querés repetir/, 'Factura C'],
      [/Cuál repetimos/, 'Cargar más'],
      ...example.steps.slice(2),
    ]);
    // La segunda lista mientras carga es la de la tanda nueva, con su guardado pendiente: se elige la 14 ahí.
    script.chooseStepWhileLoading.mockImplementation(async (...args) => {
      if (script.chooseStepWhileLoading.mock.calls.length === 2) {
        const fourteenth = onlyChoices(args[1]).find((choice) => String(choice.name).includes('00003-00000014'));

        return { answer: fourteenth?.value } as never;
      }

      return { loaded: await args[4] };
    });

    const state = await runWizard(repeatSteps(session, 3, TODAY), INITIAL);

    expect(state && buildInvoiceInput(state, session.runtime)).toEqual(fromArca.input);
    expect(terminal.text()).not.toContain(PAGE_SAVE_FAILED);

    release();
    await finishPageSaves();

    expect(terminal.text()).toContain(PAGE_SAVE_FAILED);
  });
});

/** Una factura E de bienes en dólares, cobrada en dólares, con dos ítems y FOB (la de export-repeat.flow.test.ts). */
const EXPORT_INVOICE: ExportIssuedVoucher = {
  activities: [620100],
  arcaType: 19,
  cae: '76443017205075',
  clientAddress: '123 Main St, Miami, FL',
  clientCountryCuit: 55000002126,
  clientName: 'ACME LLC',
  clientTaxId: '12-3456789',
  currencyCode: 'DOL',
  date: '20261030',
  destinationCountry: 212,
  exchangeRate: 1174.605,
  exportType: 1,
  incoterm: 'FOB',
  incotermDescription: 'FOB',
  items: [
    { description: 'Bienes varios', discount: 0, quantity: 2, total: 1000, unit: 1, unitPrice: 500 },
    { description: 'Flete', discount: 0, quantity: 1, total: 500, unit: 7, unitPrice: 500 },
  ],
  number: 1,
  paymentTerms: 'Carta de crédito',
  pointOfSale: 4,
  result: 'A',
  sameCurrency: true,
  total: 1500,
};

const EXPORT_TABLES = {
  activities: [{ id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' }],
  countries: [{ code: 212, name: 'ESTADOS UNIDOS' }],
  countryCuits: [{ countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 }],
};

const EXPORT_STEPS: Steps = [
  [/Cuál repetimos/, '00004-00000001'],
  ...KEEP_EXPORT_ITEMS,
  [/Cómo te pagan/, 'En dólares'],
  [/Permisos de embarque/, ''],
  [/Agregamos algún opcional/, []],
];

/** Repetir la E 1 del punto de venta 4 en ese entorno, con lo que ARCA tiene de ella. */
async function repeatExport(environment: ArcliEnvironment, arcaVoucher: ExportIssuedVoucher = EXPORT_INVOICE) {
  const gateway = {
    getActivities: async () => EXPORT_TABLES.activities,
    getLanguages: async () => [],
    getLastVoucherNumber: vi.fn(async () => 1),
    getQuotations: async () => [{ code: 'DOL', date: '20261118', rate: 1450.25 }],
    getUnits: async () => [
      { id: 1, name: 'kilogramos' },
      { id: 7, name: 'unidades' },
    ],
    getVoucher: vi.fn(async (query: { readonly number: number }) => (query.number === 1 ? arcaVoucher : null)),
  } satisfies Pick<
    ExportGateway,
    'getActivities' | 'getLanguages' | 'getLastVoucherNumber' | 'getQuotations' | 'getUnits' | 'getVoucher'
  >;
  const session = createLocalFirstSession(environment, arcaHistory([]), { pointOfSale: 4 });

  script = createScript(EXPORT_STEPS);

  const state = await runWizard(exportRepeatSteps(session, gateway, EXPORT_TABLES, 4), {});

  return {
    asked: gateway.getVoucher.mock.calls.length,
    input:
      state && buildExportRepeatInput(state, { configuredActivity: session.runtime.config.exportacion?.actividad }),
  };
}

describe('Repetir E desde lo guardado (LIBRO-1 PR 3b)', () => {
  it('leída de la base, arma lo mismo que la de ARCA, con los ítems (guard del mapeo)', async () => {
    localData.store = () => memoryVoucherRecordStore();

    const fromArca = await repeatExport('testing');
    const fromRecord = await repeatExport(
      'testing',
      exportIssuedVoucherFromRecord(storedExportVoucher(EXPORT_INVOICE)),
    );

    expect(fromArca.input?.items).toHaveLength(2);
    expect(fromRecord.input).toEqual(fromArca.input);
  });

  it('en producción sale de la base, sin pedirla a ARCA, y copia lo mismo', async () => {
    localData.store = () => memoryVoucherRecordStore();

    const fromArca = await repeatExport('testing');

    localData.store = () => memoryVoucherRecordStore([storedExportVoucher(EXPORT_INVOICE)]);

    const fromRecord = await repeatExport('produccion');

    expect(fromRecord.asked).toBe(0);
    expect(fromRecord.input).toEqual(fromArca.input);
  });

  // Revisión de LIBRO-1 PR 3b: lo guardado al emitir la E (con su idioma, que FEXGetCMP también devuelve).
  it('guardada al emitir, copia lo mismo que desde ARCA', async () => {
    const arca: ExportIssuedVoucher = { ...EXPORT_INVOICE, language: 1 };

    localData.store = () => memoryVoucherRecordStore();

    const fromArca = await repeatExport('testing', arca);

    localData.store = () => memoryVoucherRecordStore([storedEmittedExportVoucher(arca)]);

    const fromRecord = await repeatExport('produccion', arca);

    expect(fromRecord.asked).toBe(0);
    expect(fromArca.input?.items).toHaveLength(2);
    expect(fromRecord.input).toEqual(fromArca.input);
  });

  it('sin leyenda de orígenes en la lista de Repetir E, aunque traiga de ARCA y guarde', async () => {
    const store = memoryVoucherRecordStore();

    localData.store = () => store;

    await repeatExport('produccion');

    expect(store.saved).not.toHaveLength(0);
    expect(textsOf(script.chooseStep.mock.calls).join('\n')).not.toMatch(ANY_LEGEND);
    expect(terminal.text()).not.toMatch(ANY_LEGEND);
  });
});
