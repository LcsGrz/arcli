import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { BACK } from '../../../modules/interactive/wizard';
import { LocalDataError } from '../../../modules/local-data/local-data-error';
import type { InvoicePdfData } from '../../../modules/pdf/pdf.types';
import { type IssuedVoucher, VoucherQueryError } from '../../../modules/vouchers/voucher-history';
import { issuerExtras } from '../../../modules/vouchers/voucher-record-issuer';
import type { StoredVoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { tryOpenUrl } from '../../../services/browser/open-url';
import { copyFileToClipboard, copyToClipboard } from '../../../services/clipboard/clipboard';
import { smtpSender } from '../../../services/email/smtp-sender';
import { at } from '../../../testing/indices';
import { mockPdfRender } from '../../../testing/pdf-renderer';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { runHistoryFlow } from '../history.flow';

import {
  arcaHistory,
  createLocalFirstSession,
  CUIT,
  issuedInvoice,
  localData,
  storedEmittedExportVoucher,
  storedEmittedInvoice,
  storedExportVoucher,
  storedInvoice,
  textsOf,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, type ScriptedAnswer } from './script';

/*
 * Consultas > Mis comprobantes: el PDF del comprobante que se está viendo. Después del detalle se pregunta, con los
 * textos de la pregunta que ya existe al emitir, y se vuelve a la lista.
 */

/** La pregunta propuesta, en un solo lugar: la de siempre del PDF. */
const PDF_QUESTION = /¿Qué hacemos con este comprobante/;
const MAKE_PDF = 'Generar el PDF';
const NO_PDF = 'Volver';

let script = createScript([]);

vi.mock('../prompts', async () => {
  const { BACK: back } = await vi.importActual<typeof import('../../../modules/interactive/wizard')>(
    '../../../modules/interactive/wizard',
  );

  return {
    askText: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    // Qué se hace con el comprobante: Esc es "No".
    chooseOne: async (
      message: string,
      choices: Parameters<typeof script.chooseStep>[1],
      _default: unknown,
      options: { readonly back: { readonly label: string; readonly value: string } },
    ) => {
      const answer = await script.chooseStep(message, [...choices, { name: options.back.label, value: 'no' }]);

      return answer === back ? 'no' : answer;
    },
    chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
    chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
      script.chooseStepWhileLoading(...args),
    // La confirmación es una lista de dos botones, y Esc es "No".
    confirm: async (message: string, yes: string, no = 'Cancelar') => {
      const answer = await script.chooseStep(message, [
        { name: yes, value: true },
        { name: no, value: false },
      ]);

      return answer !== back && answer;
    },
    eraseLastAnswer: () => undefined,
    fitPageSize: () => 12,
    isPromptCancellation: () => false,
  };
});
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);
vi.mock('../../../services/email/smtp-sender', () => ({ smtpSender: { send: vi.fn(async () => ({ rejected: [] })) } }));
vi.mock('../../../services/browser/open-url', () => ({ tryOpenUrl: vi.fn(async () => true) }));
vi.mock('../../../services/clipboard/clipboard', () => ({
  copyFileToClipboard: vi.fn(() => true),
  copyToClipboard: vi.fn(() => true),
}));
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());

/** Una E como la devuelve FEXGetCMP: con `¿` en las letras que ARCA no guarda. */
const EXPORT_FROM_ARCA: ExportIssuedVoucher = {
  activities: [],
  arcaType: 19,
  cae: '76443017205075',
  caeExpiration: '20261109',
  clientAddress: '123 Main St',
  clientCountryCuit: 55000002126,
  clientName: '¿ód¿ Inc',
  currencyCode: 'DOL',
  date: '20261030',
  destinationCountry: 212,
  exchangeRate: 1174.5,
  exportType: 2,
  items: [{ description: 'Consultoría', discount: 0, quantity: 1, total: 1500, unit: 7, unitPrice: 1500 }],
  number: 1,
  paymentTerms: '30 días ¿ banco',
  pointOfSale: 4,
  result: 'A',
  total: 1500,
};

const exportGateway = {
  getCurrencies: vi.fn(async () => [{ code: 'DOL', name: 'Dólar Estadounidense' }]),
  getDestinationCountries: vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]),
  getDestinationCountryCuits: vi.fn(async () => [
    { countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 },
  ]),
  getLastVoucherNumber: vi.fn(async () => 1),
  getUnits: vi.fn(async () => [{ id: 7, name: 'unidades' }]),
  getVoucher: vi.fn(async (): Promise<ExportIssuedVoucher> => EXPORT_FROM_ARCA),
};

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return exportGateway;
    }
  },
}));

const terminal = useTerminalCapture();

const ISSUER = { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' };
const INVOICES = [1, 2, 3].map((number) => issuedInvoice(number));

/** Lo guardado al emitir, con todo lo que lleva el PDF: no falta nada para preguntar. */
const EMITTED = INVOICES.map((invoice) => ({
  ...storedEmittedInvoice(invoice),
  condicionVenta: 'contado',
  descripcion: `Servicios del comprobante ${invoice.number}`,
  extras: issuerExtras(ISSUER),
  receptorDomicilio: 'Calle Falsa 123',
  receptorNombre: 'Cliente de Prueba SA',
}));

let drawn: InvoicePdfData[] = [];

const pdfFolder = () => join(String(process.env.ARCLI_CONFIG_DIR), 'pdf');
const savedPdfs = () =>
  existsSync(pdfFolder())
    ? readdirSync(pdfFolder(), { encoding: 'utf8', recursive: true })
        .filter((path) => path.endsWith('.pdf'))
        .map((path) => path.replaceAll('\\', '/'))
    : [];

beforeEach(() => {
  drawn = [];
  mockPdfRender(async (data) => {
    drawn.push(data);

    return new Uint8Array([1]);
  });
});

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

interface ViewOptions {
  readonly faults?: Parameters<typeof memoryVoucherRecordStore>[1];
  /** Lo guardado en esta computadora: por defecto, todo lo que lleva el PDF. */
  readonly saved?: readonly StoredVoucherRecord[];
  readonly steps?: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;
}

/** Mira la factura C 2, contesta la pregunta del PDF (y las que sigan, `steps`) y vuelve de la lista. */
async function viewSecondInvoice(answer: string, { faults, saved = EMITTED, steps = [] }: ViewOptions = {}) {
  const gateway = arcaHistory(INVOICES);
  const session = createLocalFirstSession('produccion', gateway, {
    config: { emisor: ISSUER, pdfCarpeta: pdfFolder() },
  });
  const store = memoryVoucherRecordStore(saved, faults);

  localData.store = () => store;
  script = createScript([
    [/Qué comprobantes querés consultar/, 'Factura C'],
    [/Qué factura C querés ver/, '00003-00000002'],
    [PDF_QUESTION, answer],
    ...steps,
    [/Qué factura C querés ver/, BACK],
  ]);

  await runHistoryFlow(session);

  return { gateway, session, store };
}

describe('Mis comprobantes: el PDF del que se está viendo', () => {
  it('lo genera con lo guardado, sin emitir ni pedirlo a ARCA, dice dónde quedó y vuelve a la lista', async () => {
    const { gateway, session } = await viewSecondInvoice(MAKE_PDF);

    expect(drawn).toHaveLength(1);
    expect(at(drawn, 0)).toMatchObject({
      cae: at(INVOICES, 1).cae,
      cbteDesde: 2,
      emisor: { razonSocial: ISSUER.razonSocial },
      receptor: { domicilio: 'Calle Falsa 123', razonSocial: 'Cliente de Prueba SA' },
    });
    expect(at(at(drawn, 0).items, 0).descripcion).toBe('Servicios del comprobante 2');
    expect(savedPdfs()).toEqual([`${CUIT}/factura-c_0003-00000002.pdf`]);
    expect(terminal.text()).toContain('PDF guardado en');
    expect(gateway.getVoucher).not.toHaveBeenCalled();
    expect(session.billingGateway.createVoucher).not.toHaveBeenCalled();
  });

  it('con "No" vuelve a la lista sin generarlo', async () => {
    await viewSecondInvoice(NO_PDF);

    expect(terminal.text()).toContain(at(INVOICES, 1).cae);
    expect(drawn).toEqual([]);
    expect(savedPdfs()).toEqual([]);
  });

  it('pregunta solo lo que falta, como al emitir, y no lo guarda', async () => {
    const saved = EMITTED.map((record) => ({
      ...record,
      descripcion: undefined,
      receptorDomicilio: undefined,
      receptorNumeroDocumento: '30111222',
      receptorTipoDocumento: 96,
    }));
    const { store } = await viewSecondInvoice(MAKE_PDF, {
      saved,
      steps: [
        [/^Descripción del comprobante/, 'Lo escrito ahora'],
        [/^Domicilio del receptor/, 'Avenida Nueva 456'],
      ],
    });

    expect(at(drawn, 0).receptor).toMatchObject({
      domicilio: 'Avenida Nueva 456',
      razonSocial: 'Cliente de Prueba SA',
    });
    expect(at(at(drawn, 0).items, 0).descripcion).toBe('Lo escrito ahora');
    expect(await store.findByNumber({ numero: 2, puntoVenta: 3, tipo: 11 })).toEqual(at(saved, 1));
  });

  describe('con ítems guardados', () => {
    const item = (descripcion: string) => ({
      cantidad: '1.000000',
      descripcion,
      enviadoAArca: false,
      precioUnitario: '500.000000',
      total: '500.000000',
    });

    it.each([[['Remera']], [['Remera', 'Envío']]])(
      'el PDF lleva los ítems %j, no la descripción guardada',
      async (names) => {
        await viewSecondInvoice(MAKE_PDF, { saved: EMITTED.map((record) => ({ ...record, items: names.map(item) })) });

        expect(at(drawn, 0).items.map(({ descripcion }) => descripcion)).toEqual(names);
        expect(at(drawn, 0).receptor).toMatchObject({ domicilio: 'Calle Falsa 123' });
      },
    );
  });

  it('lo que se saltea sale en los avisos, sin nombrar opciones de la línea de comandos', async () => {
    await viewSecondInvoice(MAKE_PDF, {
      saved: EMITTED.map((record) => ({
        ...record,
        condicionVenta: undefined,
        descripcion: undefined,
        extras: undefined,
        receptorDomicilio: undefined,
        receptorNombre: undefined,
        receptorNumeroDocumento: '30111222',
        receptorTipoDocumento: 96,
      })),
      steps: [
        [/^Descripción del comprobante/, ''],
        [/^Nombre o razón social del receptor/, ''],
        [/^Domicilio del receptor/, ''],
        // Omitirla es una respuesta: no falta.
        [/^Condición de venta/, 'Omitir'],
      ],
    });

    expect(drawn).toHaveLength(1);
    expect(terminal.text()).toContain('Falta la descripción del comprobante: el PDF dice "Según detalle".');
    expect(terminal.text()).toContain('Falta el nombre o razón social del receptor.');
    expect(terminal.text()).toContain('Falta el domicilio del receptor.');
    expect(terminal.text()).not.toMatch(/Falta la condición de venta/);
    expect(terminal.text()).not.toMatch(/--[a-z]/);
  });

  // Traído de ARCA: no se sabe la descripción ni la condición de venta. El nombre y el domicilio, a consumidor final sin
  // identificar, no faltan.
  it('de uno que vino de ARCA pregunta también la condición de venta', async () => {
    await viewSecondInvoice(MAKE_PDF, {
      saved: INVOICES.map((invoice) => storedInvoice({ ...invoice, caeExpiration: '20261115' })),
      steps: [
        [/^Descripción del comprobante/, ''],
        [/^Condición de venta/, 'Cheque'],
      ],
    });

    expect(at(drawn, 0)).toMatchObject({ condicionVenta: 'Cheque', receptor: { razonSocial: 'Consumidor Final' } });
  });

  it('si no se puede leer lo guardado, lo dice antes de volver a preguntar', async () => {
    await viewSecondInvoice(MAKE_PDF, {
      faults: { findByNumber: new LocalDataError('unavailable', 'falla de prueba') },
      steps: [
        [/^Descripción del comprobante/, ''],
        [/^Condición de venta/, 'Cheque'],
      ],
    });

    expect(terminal.text()).toContain('No se pudieron leer los datos guardados en esta computadora');
    expect(drawn).toHaveLength(1);
  });

  it.each<[string, Partial<IssuedVoucher>, RegExp]>([
    ['con otros tributos', { taxesAmount: 50 }, /otros tributos.* \$ 50\./],
    ['con CAEA', { emissionType: 'CAEA' }, /CAEA/],
  ])('uno %s: no ofrece el PDF, dice por qué y ofrece el resto', async (_name, fields, reason) => {
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, '00003-00000002'],
      [PDF_QUESTION, 'Volver'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(
      createLocalFirstSession('produccion', arcaHistory(INVOICES.map((invoice) => ({ ...invoice, ...fields }))), {
        config: { emisor: ISSUER, pdfCarpeta: pdfFolder() },
      }),
    );

    expect(terminal.text()).toMatch(reason);
    expect(drawn).toEqual([]);
    const offered = script.chooseStep.mock.calls.find(([message]) => PDF_QUESTION.test(message))?.[1];
    expect(textsOf(offered).join(' ')).not.toMatch(/PDF|email|WhatsApp/);
    expect(textsOf(offered).join(' ')).toContain('Hacer una nota de crédito');
  });

  it('Esc en una pregunta vuelve a la lista sin generarlo', async () => {
    await viewSecondInvoice(MAKE_PDF, {
      saved: INVOICES.map((invoice) => storedInvoice(invoice)),
      steps: [
        [/^Descripción del comprobante/, ''],
        [/^Condición de venta/, BACK],
      ],
    });

    expect(drawn).toEqual([]);
    expect(terminal.text()).toContain('No se generó el PDF.');
  });

  it('si no se puede generar, lo dice y sigue en la lista', async () => {
    mockPdfRender(async () => {
      throw new Error('no se pudo abrir la fuente');
    });

    await viewSecondInvoice(MAKE_PDF);

    expect(terminal.text()).toContain('no se pudo abrir la fuente');
    expect(savedPdfs()).toEqual([]);
  });
});

describe('Mis comprobantes: el PDF de una E', () => {
  const NAMES = {
    country: 'ESTADOS UNIDOS',
    countryCuit: 'ESTADOS UNIDOS - Persona Jurídica',
    currency: 'Dólar Estadounidense',
    units: { 7: 'unidades' },
  };
  const EMITTED_EXPORT: StoredVoucherRecord = {
    ...storedEmittedExportVoucher({ ...EXPORT_FROM_ARCA, clientName: 'Łódź Inc', paymentTerms: '30 días – banco' }),
    extras: {
      ...issuerExtras(ISSUER),
      ...storedExportVoucher({ ...EXPORT_FROM_ARCA, printedNames: NAMES }).extras,
    },
  };

  async function viewExport(
    answer: string,
    saved: StoredVoucherRecord,
    steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]> = [],
    faults?: ViewOptions['faults'],
  ) {
    vi.clearAllMocks();

    const store = memoryVoucherRecordStore([saved], faults);

    localData.store = () => store;
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura de exportación E'],
      [/Qué factura de exportación E querés ver/, '00004-00000001'],
      [PDF_QUESTION, answer],
      ...steps,
      [/Qué factura de exportación E querés ver/, BACK],
    ]);
    await runHistoryFlow(
      createLocalFirstSession('produccion', arcaHistory([]), {
        config: { emisor: ISSUER, pdfCarpeta: pdfFolder() },
        pointOfSale: 4,
      }),
    );
  }

  it('emitida con ARCLI: con lo guardado, sin preguntas ni pedirla a ARCA', async () => {
    await viewExport(MAKE_PDF, EMITTED_EXPORT);

    expect(at(drawn, 0)).toMatchObject({
      destinoComprobante: 'ESTADOS UNIDOS',
      divisa: 'USD - Dólar Estadounidense',
      formaPago: '30 días – banco',
      receptor: { cuitPais: '55000002126 (ESTADOS UNIDOS - Persona Jurídica)', razonSocial: 'Łódź Inc' },
    });
    expect(savedPdfs()).toEqual([`${CUIT}/factura-e_0004-00000001.pdf`]);
    expect(terminal.text()).toContain('PDF guardado en');
    expect(exportGateway.getVoucher).not.toHaveBeenCalled();
    expect(exportGateway.getUnits).not.toHaveBeenCalled();
  });

  it('"Mandar por email" la manda con su PDF, una sola vez', async () => {
    const claveArchivo = join(String(process.env.ARCLI_CONFIG_DIR), 'email.clave');

    writeFileSync(claveArchivo, 'contraseña-ficticia\n', { mode: 0o600 });
    writeFileSync(
      join(String(process.env.ARCLI_CONFIG_DIR), 'config.json'),
      JSON.stringify({ email: { claveArchivo, servidor: 'smtp.ficticia.test', usuario: 'ana@ficticia.test' } }),
    );

    await viewExport('Mandar por email', EMITTED_EXPORT, [[/^Email/, 'cliente@ficticia.test']]);

    expect(smtpSender.send).toHaveBeenCalledTimes(1);
  });

  it('con "No" vuelve a la lista sin generarlo', async () => {
    await viewExport(NO_PDF, EMITTED_EXPORT);

    expect(drawn).toEqual([]);
  });

  it('traída de ARCA: pregunta el nombre que puede venir cambiado y avisa de lo que no se puede corregir', async () => {
    await viewExport(MAKE_PDF, storedExportVoucher(EXPORT_FROM_ARCA), [
      [/^Nombre o razón social del receptor/, 'Łódź Inc'],
    ]);

    expect(at(drawn, 0)).toMatchObject({
      destinoComprobante: 'ESTADOS UNIDOS',
      receptor: { domicilio: '123 Main St', razonSocial: 'Łódź Inc' },
    });
    expect(terminal.text()).toMatch(/forma de pago/);
    expect(terminal.text()).not.toContain('--receptor-nombre');
  });

  it('dice por qué pregunta, y confirmar con Enter lo que trajo ARCA no calla el aviso', async () => {
    await viewExport(MAKE_PDF, storedExportVoucher(EXPORT_FROM_ARCA), [
      [/^Nombre o razón social del receptor/, '¿ód¿ Inc'],
    ]);

    expect(at(drawn, 0).receptor.razonSocial).toBe('¿ód¿ Inc');

    const [before = '', after = ''] = terminal.text().split(/avisos/i);

    expect(before).toContain('ARCA cambia por "¿"');
    expect(after).toContain('en el nombre del receptor: el PDF dice "¿ód¿ Inc"');
    expect(terminal.text()).not.toMatch(/--[a-z]/);
  });

  const withItems = (...descriptions: readonly string[]) =>
    storedExportVoucher({
      ...EXPORT_FROM_ARCA,
      clientName: 'ACME Inc',
      items: descriptions.map((description) => ({ ...at(EXPORT_FROM_ARCA.items ?? [], 0), description })),
      paymentTerms: 'Contado',
      printedNames: NAMES,
    });

  it('con un solo ítem, pregunta también su descripción si puede venir cambiada', async () => {
    await viewExport(MAKE_PDF, withItems('Us¿uga'), [[/^Descripción del ítem/, 'Usługa']]);

    expect(at(at(drawn, 0).items, 0).descripcion).toBe('Usługa');
    expect(terminal.text()).toContain('ARCA cambia por "¿"');
    expect(terminal.text()).not.toMatch(/avisos/i);
  });

  it('con varios ítems no la pregunta: solo avisa', async () => {
    await viewExport(MAKE_PDF, withItems('Us¿uga', 'Kawa', 'Pi¿a'));

    expect(at(drawn, 0).items).toHaveLength(3);
    expect(terminal.text()).toContain('la descripción del ítem 1: el PDF dice "Us¿uga".');
    expect(terminal.text()).toContain('la descripción del ítem 3: el PDF dice "Pi¿a".');
    expect(terminal.text()).not.toContain('ARCA cambia por "¿"');
    expect(terminal.text()).not.toMatch(/--[a-z]/);
  });

  it('el domicilio que ARCA no tiene y se saltea: el aviso dice qué falta', async () => {
    await viewExport(
      MAKE_PDF,
      storedExportVoucher({
        ...EXPORT_FROM_ARCA,
        clientAddress: '',
        clientName: 'ACME Inc',
        paymentTerms: 'Contado',
        printedNames: NAMES,
      }),
      [[/^Domicilio del receptor/, '']],
    );

    expect(terminal.text()).toContain('Falta el domicilio del receptor.');
    expect(terminal.text()).not.toContain('ARCA cambia por "¿"');
    expect(terminal.text()).not.toMatch(/--[a-z]/);
  });

  it('guardada entera pero sin los nombres de las tablas, y ARCA no contesta: sale con lo guardado', async () => {
    exportGateway.getVoucher.mockRejectedValueOnce(new Error('connect ECONNREFUSED 200.1.116.1:443'));
    await viewExport(MAKE_PDF, { ...EMITTED_EXPORT, extras: issuerExtras(ISSUER) });

    expect(at(drawn, 0)).toMatchObject({ destinoComprobante: '212', receptor: { razonSocial: 'Łódź Inc' } });
    expect(terminal.text()).toContain('No se pudo leer de ARCA');
  });

  it('si ARCA contesta con un error al buscarla y no está entera, lo dice y sigue en la lista', async () => {
    exportGateway.getVoucher
      .mockResolvedValueOnce(EXPORT_FROM_ARCA)
      .mockRejectedValueOnce(new VoucherQueryError('ARCA no contestó bien', {}, 'Volvé a consultar.', 'prueba'));
    await viewExport(MAKE_PDF, { ...storedExportVoucher(EXPORT_FROM_ARCA), detalleCompleto: false }, [], {
      save: new LocalDataError('disk-full', 'falla de prueba'),
    });

    expect(drawn).toEqual([]);
    expect(terminal.text()).toContain('ARCA no contestó bien');
  });
});

describe('Mis comprobantes: mandarlo por WhatsApp', () => {
  beforeEach(() => {
    vi.mocked(tryOpenUrl).mockClear();
    vi.mocked(copyFileToClipboard).mockClear();
    vi.mocked(copyToClipboard).mockClear();
  });

  it('hace el PDF, abre el chat y copia el PDF, sin enviar nada', async () => {
    await viewSecondInvoice('Mandar por WhatsApp');

    expect(savedPdfs()).toEqual([`${CUIT}/factura-c_0003-00000002.pdf`]);
    expect(tryOpenUrl).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^https:\/\/wa\.me\/\?text=Hola/));
    expect(copyFileToClipboard).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/factura-c_0003-00000002\.pdf$/));
    expect(copyToClipboard).not.toHaveBeenCalled();
    expect(terminal.text()).toContain('El PDF quedó copiado: elegí el chat');
    expect(smtpSender.send).not.toHaveBeenCalled();
  });
});
