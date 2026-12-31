import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND } from '../../../modules/catalog/export-kinds';
import type { ExportGateway } from '../../../modules/export/export.gateway';
import type { ExportIssuedVoucher } from '../../../modules/export/export.types';
import { buildExportNoteInput } from '../../../modules/interactive/export-note-input';
import { BACK, runWizard } from '../../../modules/interactive/wizard';
import { VoucherQueryError } from '../../../modules/vouchers/voucher-history';
import { voucherQueryError } from '../../../services/arca/voucher-query-error';
import { exportAnswer } from '../../../testing/arca-answers';
import { voucherWithoutCountryCuit } from '../../../testing/export-without-country-cuit';
import { createExportSession } from '../../../testing/interactive-sessions';
import { printed } from '../../../testing/printed';
import type { CliArcaRuntime } from '../../arca-runtime';
import { serializeCliError } from '../../error-output';
import { exportNoteSteps, runExportNoteFlow } from '../export-note.flow';

import { createScript, editing, KEEP, noteExportItem, rejecting, singleExportItem } from './script';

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
          Cbte_tipo: 21,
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

describe('runExportNoteFlow', () => {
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

  it('busca la factura E, vuelve a preguntar si no existe y emite la nota de crédito con sus datos', async () => {
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '9'],
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('500', 'Descuento por volumen'),
      [/Agregamos algún opcional/, []],
      [/Emitimos la nota de crédito de exportación E en testing/, 'Sí, emitir ahora'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'credito');

    // El mismo aviso que las notas A, B y C (selector de comprobantes).
    expect(printed()).toContain('No existe la factura de exportación E N° 00004-00000009.');
    expect(printed()).toContain('Factura de exportación E 00004-00000001 del 30/10/2026 a ACME LLC, por 1.500 USD.');
    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        Cbte_nro: 1,
        Cbte_Tipo: 21,
        Cliente: 'ACME LLC',
        Cmps_asoc: { Cmp_asoc: [{ Cbte_cuit: 20111111112, Cbte_nro: 1, Cbte_punto_vta: 4, Cbte_tipo: 19 }] },
        Imp_total: 500,
        Moneda_ctz: 1174.605,
        Permiso_existente: '',
      }),
    );
    expect(printed()).toContain("arcli nce --ar 1 --apv 4 --item 'Descuento por volumen|1|500' --testing --emitir");
  });

  it.each(['credito', 'debito'] as const)(
    'nota de %s sobre una E que ARCA devuelve con el CUIT de país en 0: la vista previa sale con el de la tabla',
    async (kind) => {
      const associated = await voucherWithoutCountryCuit();

      vi.mocked(gateway.getVoucher).mockResolvedValue(associated);
      script = createScript([
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '4'],
        [/^Número:/, '1'],
        [/En qué moneda va la nota/, 'En USD'],
        ...noteExportItem('500', 'Descuento por volumen'),
        [/Agregamos algún opcional/, []],
        [/Emitimos/, 'No, dejar sin emitir'],
      ]);

      await runExportNoteFlow(createExportSession(4), kind);

      expect(printed()).toMatch(/CUIT del país del cliente\s+55-00000212-6/);
      expect(printed()).not.toContain('--cuit-pais');
    },
  );

  it('en servicios no pregunta la cotización: muestra la del asociado, que es la que va (2053, NAV-9)', async () => {
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('500'),
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'credito');

    expect(script.asked.some((message) => message.startsWith('Cotización'))).toBe(false);
    expect(printed().replace(/\s+/g, ' ')).toContain(
      'Cotización: 1.174,605 por USD, la de la factura E. ARCA no acepta otra en servicios.',
    );
    expect(printed()).not.toContain('--cm');
  });

  it('la descripción del ítem más larga que la de ARCA da el error 1770 y vuelve a preguntar (#219)', async () => {
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      [/^Ítems de .*: modificá o eliminá ítems/, editing({ edit: ['Según detalle'] })],
      [/Descripción del ítem 1/, rejecting('Descuento', ['a'.repeat(4001), /más de 4\.000 caracteres.*error 1770/])],
      [/Cantidad/, KEEP],
      [/Unidad/, ''],
      [/^(?:Importe|Precio unitario)/, '500'],
      [/Importe total/, 'Confirmar'],
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'credito');

    expect(gateway.authorize).not.toHaveBeenCalled();
    expect(printed()).toContain("arcli nce --ar 1 --apv 4 --item 'Descuento|1|500' --testing --emitir");
  });

  it('en bienes pregunta los permisos de embarque y los informa sin --permiso-existente', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValueOnce({ ...INVOICE, exportType: 1 });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      [/Cotización de USD \(la de la factura E es 1\.174,605\)/, '1174,605'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, '26001EC01000123A'],
      [/Agregamos algún opcional/, []],
      [/Emitimos la nota de débito de exportación E en testing/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'debito');

    expect(printed()).toContain(
      "arcli nde --ar 1 --apv 4 --item 'Según detalle|1|100' --permiso 26001EC01000123A --testing --emitir",
    );
  });

  it('arranca en el editor con los ítems de la factura; en la NC, con un total mayor, "Confirmar" está deshabilitado con su motivo y bajando el precio se sigue', async () => {
    const ITEMS = /^Ítems de .*: modificá o eliminá ítems/;

    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      // Sin "Monto de la nota" ni "Detalle": el renglón de la factura, para modificar (NAV-10).
      [ITEMS, editing({ edit: ['Según detalle'] })],
      [/Descripción del ítem 1/, KEEP],
      [/Cantidad/, KEEP],
      [/Unidad/, ''],
      [/^Importe en USD/, '2000'],
      [/Importe total de la nota de crédito de exportación E: 2\.000 USD/, 'Modificar los ítems'],
      [ITEMS, editing({ edit: ['Según detalle'] })],
      [/Descripción del ítem 1/, KEEP],
      [/Cantidad/, KEEP],
      [/Unidad/, ''],
      [/^Importe en USD/, '1.000'],
      [/Importe total de la nota de crédito de exportación E: 1\.000 USD/, 'Confirmar'],
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'credito');

    const totals = script.chooseStep.mock.calls.filter(([message]) => /^Importe total/.test(message));

    expect(script.editRowsStep.mock.calls[0]?.[1].map((row) => row.total)).toEqual(['1.500 USD']);
    expect(totals[0]?.[1][0]).toMatchObject({
      disabled: 'No puede superar el total de la factura E 00004-00000001, de 1.500 USD.',
      short: 'Confirmar',
    });
    expect(totals[0]?.[2]).toBe('modificar');
    expect(totals[1]?.[1][0]).toMatchObject({ disabled: false, short: 'Confirmar' });
    expect(printed()).toContain("arcli nce --ar 1 --apv 4 --item 'Según detalle|1|1000' --testing --emitir");
  });

  it('si el asociado tiene un anticipo (97), lo copia como 1 x su importe, sin aviso, como "Repetir" E', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValueOnce({
      ...INVOICE,
      items: [
        { description: 'Bienes', discount: 0, quantity: 1, total: 1600, unit: 7, unitPrice: 1600 },
        { description: 'Anticipo', discount: 0, quantity: 0, total: -100, unit: 97, unitPrice: 0 },
      ],
    });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      [/^Ítems de .*: modificá o eliminá ítems/, BACK],
      [/En qué moneda va la nota/, BACK],
      [/Sobre qué factura de exportación E/, BACK],
    ]);

    await runExportNoteFlow(createExportSession(4), 'debito');

    expect(printed()).not.toContain('que el asistente no informa');
    expect(script.editRowsStep.mock.calls[0]?.[1].map((row) => row.title)).toEqual(['Bienes', 'Anticipo']);
  });

  it('si no se sabe si el asociado existe, muestra el error y vuelve a preguntar el número (ERR-15)', async () => {
    const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    vi.mocked(gateway.getVoucher).mockRejectedValueOnce(
      new VoucherQueryError('No se sabe si existe', { errores: [] }, 'Volvé a consultar.', 'respuesta inesperada'),
    );
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/Sobre qué factura de exportación E/, BACK],
    ]);

    await runExportNoteFlow(createExportSession(4), 'credito');

    expect(errors.mock.calls.join('')).toContain('No se sabe si existe');
    expect(printed()).not.toContain('ARCA no tiene');
  });

  describe('con un error de ARCA por el asociado (ARQ-22)', () => {
    const queryError = () =>
      voucherQueryError({
        as: { code: 'ARCA_EXPORT_ERROR', details: {} },
        errors: [{ code: 1510, msg: 'Punto de venta' }],
        number: 1,
        pointOfSale: 4,
      });
    // Sin su tipo no se sabe si el leido es el de la nota: la vista previa lo consulta (REV-53).
    const WITHOUT_TYPE = { ...INVOICE, arcaType: 0 };
    const SHOWN = 'el comprobante asociado 00004-00000001 y no se sabe si existe: 1510 Punto de venta';
    const shownIn = (errors: { readonly mock: { readonly calls: unknown[][] } }) =>
      errors.mock.calls.join('').replace(/[│┃╏\s]+/g, ' ');

    it('al buscarlo, lo muestra, sigue y se emite', async () => {
      const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

      vi.mocked(gateway.getVoucher).mockRejectedValueOnce(queryError());
      script = createScript([
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '4'],
        [/^Número:/, '1'],
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '4'],
        [/^Número:/, '1'],
        [/En qué moneda va la nota/, 'En USD'],
        ...noteExportItem('500', 'Descuento'),
        [/Agregamos algún opcional/, []],
        [/Emitimos/, 'Sí, emitir ahora'],
      ]);

      await runExportNoteFlow(createExportSession(4), 'credito');

      // Al buscarlo en el selector, el texto de las notas A, B y C; el del asociado sale en la vista previa.
      expect(shownIn(errors)).toContain('el comprobante 00004-00000001 y no se sabe si existe: 1510 Punto de venta');
      expect(gateway.authorize).toHaveBeenCalledTimes(1);
    });

    it('en la vista previa, vuelve a la última pregunta sin perder lo cargado y se emite', async () => {
      const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

      vi.mocked(gateway.getVoucher).mockResolvedValueOnce(WITHOUT_TYPE).mockRejectedValueOnce(queryError());
      script = createScript([
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '4'],
        [/^Número:/, '1'],
        [/En qué moneda va la nota/, 'En USD'],
        ...noteExportItem('500', 'Descuento'),
        [/Agregamos algún opcional/, []],
        [/Agregamos algún opcional/, []],
        [/Emitimos/, 'Sí, emitir ahora'],
      ]);

      await runExportNoteFlow(createExportSession(4), 'credito');

      expect(shownIn(errors)).toContain(SHOWN);
      expect(printed().replace(/[│┃╏\s]+/g, ' ')).toContain('No se emitió nada. Volvemos a la última pregunta');
      expect(gateway.authorize).toHaveBeenCalledWith(expect.objectContaining({ Imp_total: 500 }));
    });

    it.each([
      ['de red', new Error('ETIMEDOUT')],
      ['de autorización', new AppError('Sin autorizar', { code: 'WSFEX_SERVICE_NOT_AUTHORIZED' })],
    ])('sin cambios: un error %s en la vista previa sale al menú', async (_name, error) => {
      vi.mocked(gateway.getVoucher).mockResolvedValueOnce(WITHOUT_TYPE).mockRejectedValueOnce(error);
      script = createScript([
        [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
        [/^Punto de venta:/, '4'],
        [/^Número:/, '1'],
        [/En qué moneda va la nota/, 'En USD'],
        ...noteExportItem('500', 'Descuento'),
        [/Agregamos algún opcional/, []],
      ]);

      await expect(runExportNoteFlow(createExportSession(4), 'credito')).rejects.toBe(error);
    });
  });

  it('sin cambios: otro error al buscar el asociado sale al menú', async () => {
    vi.mocked(gateway.getVoucher).mockRejectedValueOnce(new Error('ETIMEDOUT: Transacción Activa'));
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
    ]);

    const error: unknown = await runExportNoteFlow(createExportSession(4), 'credito').catch(
      (reason: unknown) => reason,
    );

    expect(error).toMatchObject({ message: 'ETIMEDOUT: Transacción Activa' });
    expect(JSON.stringify(serializeCliError(error))).toContain('repetí la consulta');
  });

  it('ajusta otra nota E con --ac y suma los opcionales, sin ofrecer la cotización en servicios', async () => {
    const debitNote: ExportIssuedVoucher = {
      ...INVOICE,
      arcaType: 20,
      associatedVoucher: { arcaType: 19, number: 1, pointOfSale: 4 },
      number: 3,
      total: 200,
    };

    vi.mocked(gateway.getVoucher).mockImplementation(async (query) =>
      query.arcaType === 20 && query.number === 3 ? debitNote : null,
    );
    script = createScript([
      [/Sobre qué nota de débito de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '3'],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('200'),
      [/Agregamos algún opcional/, ['Observaciones']],
      [/^Observaciones \(/, 'Ajuste de la ND'],
      [/Observaciones comerciales/, 'Sin cargo'],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'credito', EXPORT_DEBIT_NOTE_KIND);

    expect(printed()).toContain('Nota de débito de exportación E 00004-00000003');
    expect(script.chooseManyStep.mock.calls[0]?.[1].map((choice) => choice.name)).toEqual([
      'Fecha del comprobante',
      'Idioma',
      'Observaciones',
    ]);
    expect(printed()).toContain(
      "arcli nce --ar 3 --apv 4 --ac nde --item 'Según detalle|1|200' --observaciones 'Ajuste de la ND' --obs-comerciales 'Sin cargo' --testing --emitir",
    );
  });

  it('la fecha de la nota va en los opcionales: no antes de la factura ni fuera de lo que acepta ARCA (EXPO-11)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T12:00:00-03:00'));
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('100'),
      [/Agregamos algún opcional/, ['Fecha del comprobante']],
      [
        /Fecha del comprobante/,
        rejecting(
          '31/10',
          ['27/10/2026', /error 1500/],
          ['29/10/2026', /no puede ser anterior a la de la factura.*30\/10\/2026/],
        ),
      ],
      [/Emitimos/, 'Sí, emitir ahora'],
    ]);

    try {
      await runExportNoteFlow(createExportSession(4), 'credito');
    } finally {
      vi.useRealTimers();
    }

    expect(gateway.authorize).toHaveBeenCalledWith(expect.objectContaining({ Fecha_cbte: '20261031' }));
    expect(printed()).toContain(
      "arcli nce --ar 1 --apv 4 --fecha 31/10/2026 --item 'Según detalle|1|100' --testing --emitir",
    );
  });

  // NAV-5: las reglas ven la nota como `ExportService`, con el tipo del asociado. En bienes la ventana no corta en el
  // fin de mes; sin el tipo del asociado, la regla tomaba servicios y rechazaba el 01/12.
  it('en una nota de bienes, la fecha puede pasar al mes siguiente dentro de los 5 días (1500)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-28T12:00:00-03:00'));
    vi.mocked(gateway.getVoucher).mockResolvedValue({ ...INVOICE, exportType: 1, incoterm: 'FOB' });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      [/Cotización de USD/, '1174,605'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, ['Fecha del comprobante']],
      [/Fecha del comprobante/, rejecting('01/12/2026', ['04/12/2026', /error 1500/])],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    try {
      await runExportNoteFlow(createExportSession(4), 'credito');
    } finally {
      vi.useRealTimers();
    }

    expect(printed()).toContain('--fecha 01/12/2026');
  });

  it('volver desde el primer paso vuelve al selector de comprobantes, sin preguntar sobre qué va la nota', async () => {
    script = createScript([[/Sobre qué factura de exportación E/, BACK]]);

    await expect(runExportNoteFlow(createExportSession(4), 'credito')).resolves.toBe(BACK);
  });

  it('en servicios no deja que una nota de débito ajuste otra nota y vuelve a preguntar el número', async () => {
    const creditNote: ExportIssuedVoucher = { ...INVOICE, arcaType: 21, number: 2, total: 100 };

    vi.mocked(gateway.getVoucher).mockImplementation(async (query) => (query.arcaType === 21 ? creditNote : null));
    script = createScript([
      [/Sobre qué nota de crédito de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '2'],
      [/Sobre qué nota de crédito de exportación E/, BACK],
    ]);

    await expect(runExportNoteFlow(createExportSession(4), 'debito', EXPORT_CREDIT_NOTE_KIND)).resolves.toBe(BACK);
    expect(printed()).toContain('En servicios una nota de débito E solo ajusta una factura E');
  });
});

describe('runExportNoteFlow: volver en cada paso, PV propio y cotización del asociado', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.mocked(gateway.authorize).mockClear();
    vi.mocked(gateway.getVoucher).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  it('volver desde los opcionales hasta el punto de venta pasa por cada paso y sale al selector', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue({ ...INVOICE, exportType: 1, incoterm: 'FOB' });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      [/Cotización de USD/, '1174,605'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, BACK],
      [/Permisos de embarque/, BACK],
      [/^Ítems de .*: modificá o eliminá ítems/, BACK],
      [/Cotización de USD/, BACK],
      [/En qué moneda va la nota/, BACK],
      [/Sobre qué factura de exportación E/, BACK],
    ]);

    await expect(runExportNoteFlow(createExportSession(4), 'credito')).resolves.toBe(BACK);
    expect(gateway.authorize).not.toHaveBeenCalled();
  });

  it('busca la factura en otro punto de venta escrito a mano', async () => {
    vi.mocked(gateway.getVoucher).mockImplementation(async (query) =>
      query.pointOfSale === 7 ? { ...INVOICE, pointOfSale: 7 } : null,
    );
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, rejecting('7', ['0', /punto de venta/i], ['abc', /punto de venta/i])],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('50', 'Ajuste'),
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'debito');

    expect(gateway.getVoucher).toHaveBeenCalledWith(expect.objectContaining({ number: 1, pointOfSale: 7 }));
    expect(script.askTextStep.mock.calls[0]?.[1]).toMatchObject({ defaultValue: '4' });
    expect(printed()).toContain('--apv 7');
  });

  it('en bienes en dólares pregunta la cotización con la del asociado escrita; sobre otra NC no hay tope', async () => {
    const creditNote = { ...INVOICE, arcaType: 21, exportType: 1 as const, incoterm: 'FOB', total: 100 };

    vi.mocked(gateway.getVoucher).mockResolvedValue(creditNote);
    vi.spyOn(gateway, 'getIncoterms').mockResolvedValue([{ code: 'FOB', name: 'FOB' }]);
    script = createScript([
      [/Sobre qué nota de crédito de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      [/^Cotización de USD \(la de la nota de crédito E es 1\.174,605\):$/, '1174,605'],
      ...noteExportItem('5.000'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'credito', EXPORT_CREDIT_NOTE_KIND);

    const names = (script.chooseManyStep.mock.calls[0]?.[1] ?? []).map((choice) => [choice.name, choice.description]);

    expect(script.askTextStep.mock.calls[2]?.[1]).toMatchObject({ previousAnswer: '1174,605' });
    expect(names.map(([name]) => name)).not.toContain('Cotización');
    expect(names).toContainEqual(['Descripción del incoterm', 'FOB']);
    // Sin tocarla, la toma el CLI del asociado: el comando no la lleva.
    expect(printed()).not.toContain('--cm');
  });

  it('editada, la nota la lleva con --cm (NAV-9)', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue({ ...INVOICE, exportType: 1, incoterm: 'FOB' });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      [/Cotización de USD/, '1.200'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'No, dejar sin emitir'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'debito');

    expect(printed()).toContain("arcli nde --ar 1 --apv 4 --item 'Según detalle|1|100' --cm 1200 --testing --emitir");
  });

  it('una E en pesos no pregunta la cotización', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue({ ...INVOICE, currencyCode: 'PES', exportType: 1 });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, BACK],
      [/Permisos de embarque/, BACK],
      [/^Ítems de .*: modificá o eliminá ítems/, BACK],
      [/Sobre qué factura de exportación E/, BACK],
    ]);

    await runExportNoteFlow(createExportSession(4), 'debito');

    expect(script.asked.some((message) => message.startsWith('Cotización'))).toBe(false);
  });

  it('si ARCA falla al buscar la factura, el error llega al menu', async () => {
    vi.mocked(gateway.getVoucher).mockRejectedValueOnce(new Error('ARCA no responde'));
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
    ]);

    await expect(runExportNoteFlow(createExportSession(4), 'credito')).rejects.toThrow('ARCA no responde');
  });
});

// ARQ-22: la moneda de la nota, como en A, B y C.
describe('runExportNoteFlow: la moneda de la nota (ARQ-22)', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.mocked(gateway.authorize).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  const NOTE_CURRENCY = /En qué moneda va la nota/;
  const currencyCalls = () => script.chooseStep.mock.calls.filter(([message]) => NOTE_CURRENCY.test(message));

  it('en pesos sobre una factura en dólares: va con cotización 1, sin tope, y el comando la repite con `--moneda PES`', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue(INVOICE);
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [NOTE_CURRENCY, 'En pesos'],
      // Los ítems de la factura son en dólares: no se copian. El total en pesos pasa el de la factura en dólares.
      ...singleExportItem('250.000', 'Diferencia de cambio'),
      [/Agregamos algún opcional/, []],
      [/Emitimos/, 'Sí, emitir ahora'],
    ]);

    await runExportNoteFlow(createExportSession(4), 'credito');

    expect(currencyCalls()[0]?.[1]).toMatchObject([
      { description: 'Con la misma cotización', name: 'En USD, como el comprobante' },
      { description: 'Por ejemplo, para ajustar una diferencia de cambio', name: 'En pesos' },
    ]);
    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ Imp_total: 250_000, Moneda_ctz: 1, Moneda_Id: 'PES' }),
    );
    expect(vi.mocked(gateway.authorize).mock.calls[0]?.[0]).not.toHaveProperty('CanMisMonExt');
    expect(script.asked.some((message) => message.startsWith('Cotización'))).toBe(false);
    expect(printed()).not.toContain('Cotización: 1.174,605');
    expect(printed()).toContain(
      "arcli nce --ar 1 --apv 4 --item 'Diferencia de cambio|1|250000' --moneda PES --testing --emitir",
    );
  });

  it('en bienes, en la moneda del asociado la cotización se puede cambiar, y la lista lo dice', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue({ ...INVOICE, exportType: 1, incoterm: 'FOB' });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [NOTE_CURRENCY, 'En USD'],
      [/Cotización de USD/, BACK],
      [NOTE_CURRENCY, 'En pesos'],
      [/^Descripción del ítem 1/, BACK],
      [NOTE_CURRENCY, 'En USD'],
      [/Cotización de USD/, '1174,605'],
      [/^Ítems de .*: modificá o eliminá ítems/, BACK],
      [/Cotización de USD/, BACK],
      [NOTE_CURRENCY, BACK],
      [/Sobre qué factura de exportación E/, BACK],
    ]);

    await runExportNoteFlow(createExportSession(4), 'credito');

    expect(currencyCalls()[0]?.[1][0]).toMatchObject({
      description: 'Confirmás o cambiás la cotización del comprobante',
    });
    expect(currencyCalls().map((call) => call[2])).toEqual([undefined, 'asociado', 'pesos', 'asociado']);
  });

  it('cambiar la moneda después de cargar los ítems arranca de nuevo con los del asociado', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue(INVOICE);
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [NOTE_CURRENCY, 'En pesos'],
      ...singleExportItem('250.000'),
      [/Agregamos algún opcional/, BACK],
      [/^Ítems de .*: modificá o eliminá ítems/, BACK],
      [NOTE_CURRENCY, 'En USD'],
      [/^Ítems de .*: modificá o eliminá ítems/, editing({})],
      [/Importe total/, 'Confirmar'],
      [/Agregamos algún opcional/, []],
    ]);

    const state = await runWizard(exportNoteSteps('credito', createExportSession(4), gateway, 4), {});
    const input = buildExportNoteInput(state as NonNullable<typeof state>, { kind: 'credito' });

    expect(input).toMatchObject({ amount: 1500, currencyCode: undefined, exchangeRate: undefined });
  });

  it('en pesos no avisa que los ítems del asociado no se copian', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue({
      ...INVOICE,
      items: [{ description: 'Anticipo', discount: 0, quantity: 0, total: 1500, unit: 97, unitPrice: 0 }],
    });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [NOTE_CURRENCY, 'En pesos'],
      ...singleExportItem('100'),
      [/Agregamos algún opcional/, []],
    ]);

    await runWizard(exportNoteSteps('debito', createExportSession(4), gateway, 4), {});

    expect(printed()).not.toContain('sale un renglón con el monto total');
  });

  it('sobre una factura en pesos no pregunta la moneda', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue({ ...INVOICE, currencyCode: 'PES', exchangeRate: 1 });
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      ...noteExportItem('100'),
      [/Agregamos algún opcional/, []],
    ]);

    const state = await runWizard(exportNoteSteps('credito', createExportSession(4), gateway, 4), {});

    expect(buildExportNoteInput(state as NonNullable<typeof state>, { kind: 'credito' }).currencyCode).toBeUndefined();
  });
});

describe('notas E: sin punto de venta y sin asociado elegido', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  it('sin punto de venta lo pide, y volver ahí no pregunta nada de la nota', async () => {
    script = createScript([[/^Punto de venta:/, BACK]]);

    const session = createExportSession(4);

    // Sin el de la config: con uno ahí, la E lo usa sin preguntar.
    const result = await runExportNoteFlow(
      {
        ...session,
        runtime: {
          ...session.runtime,
          config: { ...session.runtime.config, puntoVentaPorDefecto: undefined },
          pointOfSale: undefined,
        } as CliArcaRuntime,
      },
      'credito',
    );

    // Vuelve al selector de comprobantes (TUI-38): antes terminaba la nota como si se hubiera emitido.
    expect(result).toBe(BACK);
    expect(gateway.getVoucher).not.toHaveBeenCalled();
  });

  it('sin asociado elegido, los pasos ajustan la factura E', async () => {
    vi.mocked(gateway.getVoucher).mockResolvedValue(INVOICE);
    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '1'],
      [/En qué moneda va la nota/, 'En USD'],
      ...noteExportItem('100'),
      [/Agregamos algún opcional/, []],
    ]);

    const state = await runWizard(exportNoteSteps('credito', createExportSession(4), gateway, 4), {});

    expect(buildExportNoteInput(state as NonNullable<typeof state>, { kind: 'credito' })).toMatchObject({
      amount: 100,
      associatedVoucher: { number: 1, pointOfSale: 4, shortcut: undefined },
      voucherKind: EXPORT_CREDIT_NOTE_KIND,
    });
  });
});

// Revisión de NAV-3: en la nota, solo la descripción del incoterm sigue al asociado (el incoterm es el suyo).
describe('notas E: opcionales al elegir otro asociado', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    expect(script.remaining()).toBe(0);
  });

  it('el idioma elegido se mantiene y la descripción del incoterm se olvida', async () => {
    const goods = { ...INVOICE, exportType: 1 as const, incoterm: 'FOB', incotermDescription: 'Free on board' };
    const invoices: Record<number, ExportIssuedVoucher> = {
      2: { ...goods, number: 2 },
      3: { ...goods, incoterm: 'CIF', incotermDescription: 'Cost insurance freight', number: 3 },
    };
    const notesGateway: ExportGateway = {
      ...gateway,
      getLanguages: async () => [
        { id: 1, name: 'Español' },
        { id: 2, name: 'Inglés' },
      ],
      getVoucher: async (query) => invoices[query.number] ?? null,
    };
    let returned = false;
    const after = {
      name: 'despues',
      run: async () => {
        if (returned) {
          return {};
        }

        returned = true;

        return BACK;
      },
    };

    script = createScript([
      [/Sobre qué factura de exportación E/, 'Ingresar el número a mano'],
      [/^Punto de venta:/, '4'],
      [/^Número:/, '2'],
      [/En qué moneda va la nota/, 'En USD'],
      [/Cotización de USD/, '1174,605'],
      ...noteExportItem('100'),
      [/Permisos de embarque/, ''],
      [/Agregamos algún opcional/, ['Idioma', 'Descripción del incoterm']],
      [/Idioma del comprobante/, 'Inglés'],
      [/Descripción del incoterm FOB/, 'FOB Buenos Aires'],
      // "despues" vuelve: se retrocede hasta el número y se elige otra factura.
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
      [/Agregamos algún opcional/, ['Idioma']],
      [/Idioma del comprobante/, 'Inglés'],
    ]);

    const state = await runWizard([...exportNoteSteps('credito', createExportSession(4), notesGateway, 4), after], {});
    const lastSelection = script.chooseManyStep.mock.calls.at(-1);
    const shown = Object.fromEntries((lastSelection?.[1] ?? []).map((choice) => [choice.name, choice.description]));

    expect(state?.options).toEqual({ language: 2 });
    expect(lastSelection?.[2]).toEqual(['idioma']);
    expect(shown).toMatchObject({ 'Descripción del incoterm': 'Cost insurance freight', Idioma: 'Inglés' });
  });
});
