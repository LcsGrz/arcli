import { describe, expect, it } from 'vitest';

import { containsSearchWords, sortBySearchRank } from '../../../lib/text/search';
import { at, first } from '../../../testing/indices';
import { stripAnsi } from '../../../ui/primitives';
import { VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import type { IssuedVoucher } from '../voucher-history';
import {
  formatReceiver,
  formatVoucherDetailAsText,
  formatVoucherListAsText,
  formatVoucherPickerRows,
  serializeVoucherDetail,
  serializeVoucherList,
} from '../voucher-history.presenter';

const voucher: IssuedVoucher = {
  cae: '86400940834444',
  caeExpiration: '20261011',
  concept: 2,
  currency: 'PES',
  date: '20261001',
  documentNumber: 0,
  documentTypeCode: 99,
  exchangeRate: 1,
  exemptAmount: 50,
  ivaAmount: 105.05,
  netAmount: 1000.45,
  number: 12,
  result: 'A',
  taxesAmount: 0,
  total: 1180.5,
  untaxedAmount: 25,
};
const base = { environment: 'testing' as const, pointOfSale: 3, voucherKind: VOUCHER_KIND_MAP.fb };

describe('voucher-history.presenter', () => {
  it('alinea las filas del selector al dato mas largo de cada columna', () => {
    const rows = formatVoucherPickerRows(
      3,
      [
        voucher,
        { ...voucher, cae: undefined, documentNumber: 20123456786, documentTypeCode: 80, number: 13, total: 5 },
      ],
      ' · ',
    );

    expect(rows[0]).toMatch(/^00003-00000012 · 01\/10\/2026 · Consumidor final +· +\$ [\d.,]+ · CAE 86400940834444$/);
    // Sin CAE no queda un separador colgando; el receptor y el total quedan alineados con la otra fila.
    expect(rows[1]).toMatch(/^00003-00000013 · 01\/10\/2026 · CUIT 20-12345678-6 · +\$ 5$/);
    expect(at(rows, 0).indexOf(' · CAE')).toBe(at(rows, 1).length);
  });

  it('con un ancho, agranda los separadores para que las filas lo ocupen', () => {
    const natural = first(formatVoucherPickerRows(3, [voucher], ' · '));
    const [wide] = formatVoucherPickerRows(3, [voucher], ' · ', natural.length + 9);

    expect(wide).toHaveLength(natural.length + 9);
    expect(wide).toMatch(
      /^00003-00000012 {2}· {3}01\/10\/2026 {2}· {2}Consumidor final {2}· {2}.+ {2}· {2}CAE 86400940834444$/,
    );
  });

  it('si no entran en el ancho, sale el CAE y despues la fecha, y el receptor se recorta con …', () => {
    const receiver = { ...voucher, documentNumber: 20123456786, documentTypeCode: 80 };
    const [withoutCae] = formatVoucherPickerRows(3, [receiver], ' · ', 65);
    const [narrow] = formatVoucherPickerRows(3, [receiver], ' · ', 40);

    expect(withoutCae).toMatch(/^00003-00000012 +· +01\/10\/2026 +· +CUIT 20-12345678-6 +· +\$ 1\.180,50$/);
    expect(withoutCae).toHaveLength(65);
    expect(narrow).toBe('00003-00000012 · CUIT 20-1… · $ 1.180,50');
  });

  it('formatea el receptor', () => {
    expect(formatReceiver(voucher)).toBe('Consumidor final');
    expect(formatReceiver({ ...voucher, documentNumber: 30709965812, documentTypeCode: 80 })).toBe(
      'CUIT 30-70996581-2',
    );
    expect(formatReceiver({ ...voucher, documentNumber: 12345678, documentTypeCode: 96 })).toBe('DNI 12.345.678');
  });

  it('nombra cada tipo de documento como antes de usar arca-codes, y el desconocido con su código', () => {
    const receiver = (documentTypeCode: number, documentNumber: number) =>
      formatReceiver({ ...voucher, documentNumber, documentTypeCode });

    expect(receiver(80, 30709965812)).toBe('CUIT 30-70996581-2');
    expect(receiver(86, 20333333334)).toBe('CUIL 20-33333333-4');
    expect(receiver(96, 12345678)).toBe('DNI 12.345.678');
    expect(receiver(99, 0)).toBe('Consumidor final');
    expect(receiver(94, 12345678)).toBe('Pasaporte 12345678');
    expect(receiver(91, 12345678)).toBe('Doc 91 12.345.678');
  });

  it('lista los comprobantes en texto y avisa si no hay', () => {
    const text = stripAnsi(formatVoucherListAsText({ ...base, vouchers: [voucher] }));

    expect(text).toContain('ÚLTIMAS FACTURAS B · PV 3 · TESTING');
    expect(stripAnsi(formatVoucherListAsText({ ...base, environment: 'produccion', vouchers: [voucher] }))).toContain(
      'ÚLTIMAS FACTURAS B · PV 3 · PRODUCCIÓN',
    );
    expect(text).toContain('00003-00000012  01/10/2026');
    // El CAE no va en la tabla: la leyenda dice cómo verlo.
    expect(text).not.toContain('86400940834444');
    expect(text).toContain('El detalle de uno, con su CAE: `arcli consultar fb <número> --pv 3`.');
    expect(stripAnsi(formatVoucherListAsText({ ...base, vouchers: [] }))).toContain('No hay facturas B emitidas');
  });

  it('serializa la lista en JSON', () => {
    const json = serializeVoucherList({ ...base, vouchers: [voucher] });

    expect(json).toMatchObject({
      atajo: 'fb',
      comprobante: 'Factura B',
      entorno: 'testing',
      puntoVenta: 3,
      tipoArca: 6,
    });
    expect(json.comprobantes[0]).toMatchObject({
      cae: '86400940834444',
      fecha: '20261001',
      importes: { exento: 50, iva: 105.05, neto: 1000.45, noGravado: 25, total: 1180.5, tributos: 0 },
      numero: 12,
      resultado: 'A',
    });
  });

  it('muestra el detalle como ticket con el estado', () => {
    const text = stripAnsi(formatVoucherDetailAsText({ ...base, voucher }));

    expect(text).toContain('FACTURA B');
    expect(text).toContain('Importe no gravado');
    expect(text).toContain('Vencimiento CAE');
    expect(text).toContain('APROBADO');
    expect(text).not.toContain('Cotización');
    expect(
      stripAnsi(formatVoucherDetailAsText({ ...base, voucher: { ...voucher, currency: 'DOL', exchangeRate: 1200 } })),
    ).toContain('Cotización');
    expect(
      stripAnsi(formatVoucherDetailAsText({ ...base, voucher: { ...voucher, currency: 'DOL', exchangeRate: 1200.5 } })),
    ).toMatch(/Cotización\s+1\.200,50[\s\S]*Importe total\s+[\d.,]+ USD/);
  });

  // Sin cotización (ARCA no informa `MonCotiz` o lo guardado no la tiene), la fila no va: no se inventa "Cotización 1".
  it('una A, B o C en dólares sin cotización no muestra la fila', () => {
    const text = stripAnsi(
      formatVoucherDetailAsText({ ...base, voucher: { ...voucher, currency: 'DOL', exchangeRate: undefined } }),
    );

    expect(text).toContain('Moneda');
    expect(text).not.toContain('Cotización');
  });

  // Galería de la 2.7: consultar desde lo guardado no decía a quién; ARCA no lo informa, lo guardado sí.
  it('con la razón social guardada, el receptor por su nombre y el documento debajo', () => {
    const company = { ...voucher, documentNumber: 30711111111, documentTypeCode: 80 };
    const text = stripAnsi(
      formatVoucherDetailAsText({ ...base, voucher: { ...company, receiverName: 'Acme Argentina SA' } }),
    );

    expect(text).toMatch(/Receptor\s+Acme Argentina SA/);
    expect(text).toMatch(/Documento del receptor\s+CUIT 30-71111111-1/);
    expect(stripAnsi(formatVoucherDetailAsText({ ...base, voucher: company }))).not.toContain('Documento del receptor');
    expect(serializeVoucherDetail({ ...base, voucher: { ...company, receiverName: 'Acme' } })).not.toHaveProperty(
      'receiverName',
    );
  });

  it('IVA receptor y concepto en 0 (comprobante viejo) no van como "0" (TUI-20)', () => {
    const text = stripAnsi(
      formatVoucherDetailAsText({
        ...base,
        voucher: {
          ...voucher,
          concept: 0,
          documentNumber: 20123456786,
          documentTypeCode: 80,
          receiverIvaConditionCode: 0,
        },
      }),
    );

    expect(text).not.toContain('IVA receptor');
    expect(text).not.toContain('Concepto');
    expect(text).toMatch(/Receptor\s+CUIT 20-12345678-6/);
  });

  it('el detalle sin CAE lo dice, sin vencimiento ni N/D (TUI-20)', () => {
    const text = stripAnsi(
      formatVoucherDetailAsText({
        ...base,
        voucher: { ...voucher, cae: undefined, caeExpiration: undefined, result: 'R' },
      }),
    );

    expect(text).toMatch(/CAE\s+sin CAE/);
    expect(text).not.toContain('Vencimiento CAE');
    expect(text).not.toContain('N/D');
  });

  it('serializa el detalle en JSON', () => {
    expect(serializeVoucherDetail({ ...base, voucher })).toMatchObject({
      atajo: 'fb',
      caeVencimiento: '20261011',
      numero: 12,
      puntoVenta: 3,
    });
  });

  describe('lo que el SDK descartaba (SDK-13)', () => {
    const note: IssuedVoucher = {
      ...voucher,
      associatedPeriod: { from: '20260901', to: '20260930' },
      associatedVouchers: [{ arcaType: 201, cuit: '20111111112', date: '20260920', number: 7, pointOfSale: 3 }],
      currency: 'DOL',
      exchangeRate: 1452.5,
      ivaAliquots: [
        { amount: 21, base: 100, id: 5 },
        { amount: 10.5, base: 100, id: 4 },
      ],
      observations: ['El credito fiscal discriminado sera de uso exclusivo del receptor.'],
      optionals: [
        { id: '22', value: 'S' },
        { id: '99', value: 'X' },
      ],
      paymentDueDate: '20261015',
      receiverIvaConditionCode: 1,
      sameCurrency: true,
      serviceFrom: '20260901',
      serviceTo: '20260930',
      taxes: [{ amount: 35, base: 1000, description: 'Percepción IIBB', id: 2, rate: 3.5 }],
      taxesAmount: 35,
    };
    const ncea = { ...base, voucherKind: VOUCHER_KIND_MAP.ncea };

    it('los suma al JSON como campos nuevos, sin tocar los que ya estaban', () => {
      const json = serializeVoucherDetail({ ...ncea, voucher: note });

      expect(json).toMatchObject({
        alicuotasIva: [
          { baseImponible: 100, id: 5, importe: 21 },
          { baseImponible: 100, id: 4, importe: 10.5 },
        ],
        comprobantesAsociados: [
          { atajo: 'fcea', cuit: '20111111112', fecha: '20260920', numero: 7, puntoVenta: 3, tipoArca: 201 },
        ],
        condicionIvaReceptor: 1,
        importes: { tributos: 35 },
        mismaMoneda: true,
        observaciones: ['El credito fiscal discriminado sera de uso exclusivo del receptor.'],
        opcionales: [
          { id: '22', valor: 'S' },
          { id: '99', valor: 'X' },
        ],
        periodoAsociado: { desde: '20260901', hasta: '20260930' },
        servicioDesde: '20260901',
        servicioHasta: '20260930',
        tributos: [{ alicuota: 3.5, baseImponible: 1000, descripcion: 'Percepción IIBB', id: 2, importe: 35 }],
        vencimientoPago: '20261015',
      });
    });

    it('sin datos, las listas salen vacias y el resto en null', () => {
      expect(serializeVoucherDetail({ ...base, voucher })).toMatchObject({
        alicuotasIva: [],
        comprobantesAsociados: [],
        condicionIvaReceptor: null,
        mismaMoneda: null,
        observaciones: [],
        opcionales: [],
        periodoAsociado: null,
        servicioDesde: null,
        servicioHasta: null,
        tributos: [],
        vencimientoPago: null,
      });
      expect(serializeVoucherList({ ...base, vouchers: [note] }).comprobantes[0]).toMatchObject({
        comprobantesAsociados: [{ numero: 7 }],
        vencimientoPago: '20261015',
      });
    });

    it('los muestra en el ticket y las observaciones aparte', () => {
      const text = stripAnsi(formatVoucherDetailAsText({ ...ncea, voucher: note }));

      expect(text).toMatch(/IVA receptor\s+Responsable inscripto/);
      expect(text).toMatch(/Pago en la misma moneda\s+Sí/);
      expect(text).toMatch(/IVA 21%\s+21 USD sobre 100 USD/);
      expect(text).toMatch(/IVA 10,5%\s+10,50 USD sobre 100 USD/);
      expect(text).toMatch(/Percepción IIBB\s+35 USD/);
      expect(text).toMatch(/Servicio desde\s+01\/09\/2026/);
      expect(text).toMatch(/Servicio hasta\s+30\/09\/2026/);
      expect(text).toMatch(/Vencimiento del pago\s+15\/10\/2026/);
      expect(text).toMatch(/Comprobante asociado\s+Factura de crédito electrónica A/);
      expect(text).toMatch(/Número asociado\s+00003-00000007/);
      expect(text).toMatch(/CUIT asociado\s+20-11111111-2/);
      expect(text).toMatch(/Fecha asociado\s+20\/09\/2026/);
      expect(text).toMatch(/Período asociado\s+01\/09\/2026 al 30\/09\/2026/);
      expect(text).toMatch(/Anulación\s+Sí/);
      expect(text).toContain('OBSERVACIONES');
      expect(text).toContain('1. El credito fiscal discriminado sera de uso exclusivo del receptor.');
    });

    it('oculta lo que no aporta', () => {
      const text = stripAnsi(
        formatVoucherDetailAsText({
          ...base,
          voucher: {
            ...voucher,
            ivaAliquots: [{ amount: 105.05, base: 1000.45, id: 5 }],
            receiverIvaConditionCode: 5,
            sameCurrency: false,
          },
        }),
      );

      expect(text).toMatch(/Alícuota de IVA\s+21%/);
      expect(text).not.toContain('IVA receptor');
      expect(text).not.toContain('misma moneda');
      expect(text).not.toContain('asociado');
      expect(text).not.toContain('Servicio desde');
      expect(text).not.toContain('Vencimiento del pago');
      expect(text).not.toContain('OBSERVACIONES');
    });
  });
});

// Revisión de #375: el número va con ceros (`00003-00000012`), así que "12" no era una palabra entera y el
// comprobante 12 quedaba detrás de un total como $ 1.120, donde "12" es el comienzo de "120".
describe('buscar un comprobante del selector por su número', () => {
  it('"12" pone primero el comprobante 12', () => {
    const rows = formatVoucherPickerRows(3, [{ ...voucher, number: 20, total: 1120 }, voucher], ' · ');
    const typed = '12';
    const found = sortBySearchRank(
      rows.filter((row) => containsSearchWords(row, typed)),
      (row) => row,
      typed,
    );

    expect(found).toHaveLength(2);
    expect(first(found)).toMatch(/^00003-00000012 /);
  });
});
