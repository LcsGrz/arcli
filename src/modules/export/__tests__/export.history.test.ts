import { describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui/primitives';
import { EXPORT_CREDIT_NOTE_KIND, EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { lookupVoucherList } from '../../vouchers/voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../../vouchers/voucher-query';
import type { ExportGateway } from '../export.gateway';
import {
  formatExportVoucherDetailAsText,
  formatExportVoucherListAsText,
  formatExportVoucherPickerRows,
  serializeExportVoucherDetail,
  serializeExportVoucherList,
} from '../export.history.presenter';
import type { ExportIssuedVoucher } from '../export.types';

/** La nota de credito E 4-1 de testing, como la devuelve FEXGetCMP. */
const GREEN = '\u001B[32m';
const RED = '\u001B[31m';

const NOTE: ExportIssuedVoucher = {
  activities: [620100],
  arcaType: 21,
  associatedVoucher: { arcaType: 19, number: 1, pointOfSale: 4 },
  cae: '76453017205075',
  caeExpiration: '20261119',
  clientAddress: '123 Main St, Miami, FL',
  clientCountryCuit: 55000002126,
  clientName: 'ACME LLC',
  clientTaxId: '12-3456789',
  currencyCode: 'DOL',
  date: '20261109',
  destinationCountry: 212,
  exchangeRate: 1174.605,
  exportType: 2,
  number: 1,
  pointOfSale: 4,
  result: 'A',
  total: 500,
};

/** Los últimos de la E en ARCA, sin base: lo que hacía `listRecentExportVouchers` antes de LIBRO-1 PR 3a. */
async function listRecentExportVouchers(
  gateway: Pick<ExportGateway, 'getLastVoucherNumber' | 'getVoucher'>,
  pointOfSale: number,
  arcaType: 19 | 21,
  { limit = 15 }: { readonly limit?: number } = {},
) {
  const source = { ...resolveQueryableVoucher(arcaType === 19 ? 'fe' : 'nce'), gateway } as VoucherSource;

  return (await lookupVoucherList(source, { environment: 'testing', limit, pointOfSale }, { arcaOnly: false }))
    .vouchers;
}

describe('los últimos de la E', () => {
  it('pide el último de ese tipo y va hacia atrás, sin los que no existen', async () => {
    const getVoucher = vi.fn(async (query: { number: number }) =>
      query.number === 2 ? null : { ...NOTE, number: query.number },
    );
    const gateway = { getLastVoucherNumber: vi.fn(async () => 3), getVoucher };
    const vouchers = await listRecentExportVouchers(gateway, 4, 21, { limit: 5 });

    expect(gateway.getLastVoucherNumber).toHaveBeenCalledWith(21, 4);
    expect(vouchers.map((voucher) => voucher.number)).toEqual([3, 1]);
    expect(getVoucher).toHaveBeenCalledWith({ arcaType: 21, number: 3, pointOfSale: 4 });
  });

  it('sin comprobantes no consulta ninguno', async () => {
    const gateway = { getLastVoucherNumber: vi.fn(async () => 0), getVoucher: vi.fn() };

    await expect(listRecentExportVouchers(gateway, 4, 19)).resolves.toEqual([]);
    expect(gateway.getVoucher).not.toHaveBeenCalled();
  });
});

describe('salida de ultimos y consultar con la E', () => {
  const report = { environment: 'testing' as const, pointOfSale: 4, voucherKind: EXPORT_CREDIT_NOTE_KIND };

  it('el listado muestra número, fecha, cliente y total; el CAE, con `consultar` en la leyenda', () => {
    const text = stripAnsi(formatExportVoucherListAsText({ ...report, vouchers: [NOTE] }));

    expect(text).toContain('PV 4');
    expect(text).toMatch(/Número {10}Fecha {7}Receptor {4}Total\s*$/m);
    expect(text).toMatch(/00004-00000001 {2}09\/11\/2026 {2}ACME LLC {2}500 USD\s*$/m);
    expect(text).not.toContain('76453017205075');
    expect(text).toContain('El detalle de uno, con su CAE: `arcli consultar nce <número> --pv 4`.');
  });

  it('sin comprobantes lo dice', () => {
    const text = stripAnsi(
      formatExportVoucherListAsText({ ...report, voucherKind: EXPORT_VOUCHER_KIND, vouchers: [] }),
    );

    expect(text).toContain('No hay facturas de exportación E emitidas en el punto de venta 4.');
  });

  it('el detalle muestra el comprobante asociado', () => {
    const text = stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher: NOTE }));

    expect(text).toMatch(/Comprobante asociado\s+Factura de exportación E 00004-00000001/);
    expect(text).toContain('APROBADO');
  });

  it('el JSON usa las claves de la E', () => {
    expect(serializeExportVoucherDetail({ ...report, voucher: NOTE })).toMatchObject({
      atajo: 'nce',
      cae: '76453017205075',
      cliente: 'ACME LLC',
      comprobanteAsociado: { atajo: 'fe', numero: 1, puntoVenta: 4, tipoArca: 19 },
      destino: { codigo: 212 },
      entorno: 'testing',
      moneda: 'DOL',
      numero: 1,
      puntoVenta: 4,
      tipoArca: 21,
      total: 500,
    });
    expect(serializeExportVoucherList({ ...report, vouchers: [NOTE] }).comprobantes).toHaveLength(1);
  });
});

// Tests primero: FEXGetCMP trae los permisos de embarque; `consultar` y `ultimos` los mostraban vacíos.
describe('los permisos de embarque de una E consultada', () => {
  const report = { environment: 'testing' as const, pointOfSale: 4, voucherKind: EXPORT_VOUCHER_KIND };
  const GOODS: ExportIssuedVoucher = {
    ...NOTE,
    arcaType: 19,
    associatedVoucher: undefined,
    exportType: 1,
    permits: [
      { destination: 212, permit: '26001EC01000001A' },
      { destination: 212, permit: '26001EC01000002B' },
    ],
  };

  it('el detalle los muestra en una fila', () => {
    const text = stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher: GOODS }));

    expect(text).toMatch(/Permisos de embarque\s+26001EC01000001A, 26001EC01000002B/);
  });

  it('un permiso sin destino sale con Dst_merc en null; el texto lo muestra igual', () => {
    const voucher = { ...GOODS, permits: [{ permit: '26001EC01000001A' }] };

    expect(serializeExportVoucherDetail({ ...report, voucher }).permisos).toEqual([
      { Dst_merc: null, Id_permiso: '26001EC01000001A' },
    ]);
    expect(stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher }))).toMatch(
      /Permisos de embarque\s+26001EC01000001A/,
    );
  });

  it('el JSON los trae con las claves del JSON al emitir', () => {
    const expected = [
      { Dst_merc: 212, Id_permiso: '26001EC01000001A' },
      { Dst_merc: 212, Id_permiso: '26001EC01000002B' },
    ];

    expect(serializeExportVoucherDetail({ ...report, voucher: GOODS }).permisos).toEqual(expected);
    expect(serializeExportVoucherList({ ...report, vouchers: [GOODS] }).comprobantes[0]).toMatchObject({
      permisos: expected,
    });
  });

  it('sin permisos, ni la fila ni nada en la lista del JSON', () => {
    const text = stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher: { ...GOODS, permits: [] } }));

    expect(text).not.toContain('Permisos de embarque');
    expect(serializeExportVoucherDetail({ ...report, voucher: { ...GOODS, permits: [] } }).permisos).toEqual([]);
    expect(serializeExportVoucherDetail({ ...report, voucher: { ...GOODS, permits: undefined } }).permisos).toEqual([]);
  });
});

describe('salida de la E con datos que faltan, en pesos o rechazada', () => {
  const report = { environment: 'produccion' as const, pointOfSale: 4, voucherKind: EXPORT_VOUCHER_KIND };
  /** Una factura en pesos, sin asociado, CAE, ID impositivo, CUIT de país ni resultado. */
  const BARE: ExportIssuedVoucher = {
    ...NOTE,
    arcaType: 19,
    associatedVoucher: undefined,
    cae: undefined,
    caeExpiration: undefined,
    clientCountryCuit: undefined,
    clientTaxId: undefined,
    currencyCode: 'PES',
    exchangeRate: 1,
    result: undefined,
  };

  it('el detalle no muestra las filas sin dato, ni cotización en pesos, ni resultado', () => {
    const text = stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher: BARE }));

    expect(text).not.toContain('Comprobante asociado');
    expect(text).not.toContain('ID impositivo');
    expect(text).not.toContain('CUIT del país');
    expect(text).not.toContain('Vencimiento CAE');
    expect(text).not.toContain('Cotización');
    expect(text).toMatch(/CAE\s+sin CAE/);
    expect(text).not.toContain('N/D');
    expect(text).not.toContain('APROBADO');
    expect(text).not.toContain('RECHAZADO');
  });

  it('el detalle de una moneda extranjera muestra la cotización, y el CUIT del país con guiones', () => {
    const text = stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher: NOTE }));

    // Como en la ficha de A, B y C: la cotización en su fila, debajo de la moneda.
    expect(text.replace(/[│\s]+/g, ' ')).toContain('Moneda Dólares estadounidenses (USD) Cotización 1.174,605');
    expect(text).toMatch(/CUIT del país del cliente\s+55-00000212-6/);
    expect(text).toMatch(/Vencimiento CAE\s+19\/11\/2026/);
  });

  it('sin ítems, incoterm, idioma, forma de pago ni misma moneda, esas filas no van', () => {
    const text = stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher: { ...BARE, activities: [] } }));

    for (const label of ['Actividad', 'Incoterm', 'Idioma', 'Forma de pago', 'Pago en la misma moneda', ' x ']) {
      expect(text).not.toContain(label);
    }
  });

  // 0 es lo que pone services/arca si ARCA no informa el destino o la cotización: no es un país ni una cotización.
  it('sin destino ni cotización informados (0), esas filas no van', () => {
    const text = stripAnsi(
      formatExportVoucherDetailAsText({
        ...report,
        voucher: { ...NOTE, destinationCountry: 0, exchangeRate: 0 },
      }),
    );

    expect(text).not.toContain('País de destino');
    expect(text).not.toContain('Cotización');
    expect(text).toContain('Dólares estadounidenses (USD)');
  });

  // Con color, el recuadro de una aprobada va en verde y el de una rechazada en rojo.
  it.each([
    ['A', GREEN, RED],
    ['R', RED, GREEN],
  ] as const)('con color, una con resultado %s va en su tono', (result, tone, other) => {
    vi.stubEnv('NO_COLOR', '');
    vi.stubEnv('FORCE_COLOR', '1');

    try {
      const output = formatExportVoucherDetailAsText({ ...report, voucher: { ...BARE, result } });

      expect(output).toContain(tone);
      expect(output).not.toContain(other);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('una rechazada lo dice al pie', () => {
    expect(stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher: { ...BARE, result: 'R' } }))).toContain(
      'RECHAZADO',
    );
  });

  it('un asociado de un tipo que no es E se nombra por su tipo de ARCA', () => {
    const voucher = { ...NOTE, associatedVoucher: { arcaType: 1, number: 7, pointOfSale: 2 } };

    expect(stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher }))).toMatch(
      /Comprobante asociado\s+Tipo 1 00002-00000007/,
    );
    expect(serializeExportVoucherDetail({ ...report, voucher }).comprobanteAsociado).toEqual({
      atajo: null,
      numero: 7,
      puntoVenta: 2,
      tipoArca: 1,
    });
  });

  it('el listado de uno sin CAE es igual: el CAE no va en la tabla', () => {
    const text = stripAnsi(formatExportVoucherListAsText({ ...report, vouchers: [BARE] }));

    expect(text).toMatch(/00004-00000001 {2}09\/11\/2026 {2}ACME LLC {2}\$ 500\s*$/m);
    expect(text).not.toMatch(/CAE \d/);
    expect(text).toContain('PRODUCCIÓN');
  });

  it('el JSON pone null en lo que falta, sin sacar claves', () => {
    const json = serializeExportVoucherDetail({ ...report, voucher: BARE });

    expect(json).toMatchObject({
      cae: null,
      caeVencimiento: null,
      comprobanteAsociado: null,
      cuitPaisCliente: null,
      entorno: 'produccion',
      idImpositivo: null,
      resultado: null,
    });
    expect(serializeExportVoucherList({ ...report, vouchers: [] })).toEqual({
      atajo: 'fe',
      comprobante: 'Factura de exportación E',
      comprobantes: [],
      entorno: 'produccion',
      puntoVenta: 4,
      tipoArca: 19,
    });
  });

  it('las filas del selector del asistente llevan número, fecha, cliente, total y CAE si lo tiene', () => {
    const rows = formatExportVoucherPickerRows([NOTE, BARE], ' · ').map(stripAnsi);

    expect(rows[0]).toMatch(/00004-00000001.*09\/11\/2026.*ACME LLC.*500 USD.*CAE 76453017205075/);
    expect(rows[1]).not.toContain('CAE');
  });
});

describe('el detalle de la E completo, como la vista previa al emitir', () => {
  const report = { environment: 'testing' as const, pointOfSale: 4, voucherKind: EXPORT_VOUCHER_KIND };
  /** Una factura E de bienes con todo lo que trae FEXGetCMP. */
  const FULL: ExportIssuedVoucher = {
    ...NOTE,
    activities: [620100, 711001],
    arcaType: 19,
    associatedVoucher: undefined,
    exportType: 1,
    incoterm: 'FOB',
    incotermDescription: 'FREE ON BOARD',
    items: [
      { description: 'Vino Malbec', discount: 0, quantity: 12, total: 300, unit: 7, unitPrice: 25 },
      { description: 'Yerba', discount: 0, quantity: 2.5, total: 200, unit: 1, unitPrice: 80 },
    ],
    language: 2,
    paymentTerms: 'Transferencia Internacional',
    sameCurrency: true,
  };
  const detail = (options?: Parameters<typeof formatExportVoucherDetailAsText>[1]) =>
    stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher: FULL }, options));

  it('el país con el nombre que le pasan, como la vista previa; sin nombre, el código', () => {
    expect(detail({ countryName: 'ESTADOS UNIDOS' })).toMatch(/País de destino\s+212 - ESTADOS UNIDOS/);
    expect(detail()).toMatch(/País de destino\s+212\s+│/);
  });

  it('incoterm, idioma, actividades, forma de pago y misma moneda', () => {
    const text = detail();

    expect(text).toMatch(/Incoterm\s+FOB - FREE ON BOARD/);
    expect(text).toMatch(/Idioma\s+2 - Inglés/);
    expect(text).toMatch(/Actividad\s+620100, 711001/);
    expect(text).toMatch(/Forma de pago\s+Transferencia Internacional/);
    expect(text).toMatch(/Pago en la misma moneda\s+Sí/);
  });

  it('los ítems, entre los datos y el importe total, con el importe alineado al total', () => {
    const lines = detail().split('\n');
    const wine = lines.findIndex((line) => line.includes('12 x Vino Malbec'));
    const total = lines.findIndex((line) => line.includes('Importe total'));

    expect(wine).toBeGreaterThan(lines.findIndex((line) => line.includes('Cotización')));
    // Sin la tabla de unidades: la de siempre (7) no se nombra y otra va con su código; la descripción larga se parte.
    expect(lines[wine + 1]).toMatch(/2,50 x Yerba \(unidad de medida\s+200 USD/);
    expect(lines[wine + 2]).toMatch(/│\s+1\)\s+│/);
    expect(lines[wine]).not.toContain('(');
    expect(total).toBeGreaterThan(wine);
    expect(lines[wine]?.indexOf('300 USD')).toBe(lines[total]?.indexOf('500 USD'));
  });

  it('la bonificación (99) y el anticipo (97), con cantidad 0 como los guarda ARCA, van sin "0 x", con su nombre', () => {
    const voucher: ExportIssuedVoucher = {
      ...FULL,
      items: [
        { description: 'Descuento', discount: 0, quantity: 0, total: -50, unit: 99, unitPrice: 0 },
        { description: 'Anticipo', discount: 0, quantity: 0, total: -20, unit: 97, unitPrice: 0 },
      ],
    };
    const text = stripAnsi(formatExportVoucherDetailAsText({ ...report, voucher }));

    expect(text).toMatch(/│ {2}Descuento \(bonificación\)\s+-50 USD/);
    expect(text).toMatch(/│ {2}Anticipo \(seña\/anticipo\)\s+-20 USD/);
    expect(text).not.toContain('0 x');
  });

  it('el JSON no cambia: sin nombre del país ni claves nuevas', () => {
    expect(Object.keys(serializeExportVoucherDetail({ ...report, voucher: FULL }))).toEqual(
      Object.keys(serializeExportVoucherDetail({ ...report, voucher: NOTE })),
    );
    expect(serializeExportVoucherDetail({ ...report, voucher: FULL }).destino).toEqual({ codigo: 212 });
  });
});
