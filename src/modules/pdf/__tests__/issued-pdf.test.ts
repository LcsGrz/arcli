import { describe, expect, it } from 'vitest';

import { storedRecord } from '../../../testing/voucher-record-stores';
import { VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import type { FacturaA } from '../../catalog/voucher-values';
import { type ArcliConfig, arcliConfigSchema } from '../../config/config.schemas';
import type { IssuedVoucher } from '../../vouchers/voucher-history';
import { recordFromIssuedVoucher } from '../../vouchers/voucher-record.mapping';
import { issuerExtras } from '../../vouchers/voucher-record-issuer';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import { issuedPdf } from '../issued-pdf';
import { billingPdfVoucher, pdfVoucherData } from '../pdf-generation';

/*
 * De lo consultado y lo guardado a lo que recibe el PDF: los bordes que `pdf-generar.test.ts` no recorre emitiendo.
 */

const EMISOR = { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' };

const VOUCHER: IssuedVoucher = {
  cae: '76463926580001',
  caeExpiration: '20261211',
  concept: 1,
  currency: 'PES',
  date: '20261201',
  documentNumber: 30_709_965_812,
  documentTypeCode: 80,
  emissionType: 'CAE',
  exchangeRate: 1,
  ivaAliquots: [{ amount: 210, base: 1000, id: 5 }],
  ivaAmount: 210,
  netAmount: 1000,
  number: 42,
  receiverIvaConditionCode: 1,
  result: 'A',
  total: 1210,
};

const configWith = (values: Record<string, unknown> = {}): ArcliConfig =>
  arcliConfigSchema.parse({ cuit: '20111111112', emisor: EMISOR, ...values });

const recordWith = (values: Partial<StoredVoucherRecord> = {}): StoredVoucherRecord => ({
  ...storedRecord(recordFromIssuedVoucher(VOUCHER, { puntoVenta: 3, tipo: 1 }), '2026-12-01T15:00:00.000Z'),
  ...values,
});

function issue({
  config = configWith(),
  record,
  voucher = {},
}: {
  readonly config?: ArcliConfig;
  readonly record?: StoredVoucherRecord;
  readonly voucher?: Partial<IssuedVoucher>;
}) {
  return issuedPdf({
    config,
    detail: {
      environment: 'produccion',
      pointOfSale: 3,
      service: 'wsfe',
      voucher: { ...VOUCHER, ...voucher },
      voucherKind: VOUCHER_KIND_MAP.fa,
    },
    record,
  });
}

const dataOf = ({ config, input, result }: ReturnType<typeof issue>) =>
  pdfVoucherData(billingPdfVoucher(result, input, config), config);

describe('issuedPdf: el emisor', () => {
  it('guardado a medias: lo que falta sale de la config, y lo guardado gana', () => {
    const record = recordWith({ extras: issuerExtras({ razonSocial: 'La De Antes SA' }) });

    expect(issue({ config: configWith({ emisor: { ...EMISOR, iibb: '901' } }), record }).config.emisor).toEqual({
      ...EMISOR,
      iibb: '901',
      razonSocial: 'La De Antes SA',
    });
  });

  it('el logo es siempre el de la config, que no se guarda', () => {
    const config = configWith({ emisor: { logo: '/carpeta/logo.png' } });

    expect(issue({ config, record: recordWith({ extras: issuerExtras(EMISOR) }) }).config.emisor).toEqual({
      ...EMISOR,
      logo: '/carpeta/logo.png',
    });
  });
});

describe('issuedPdf: la leyenda de pago en CBU informada', () => {
  const legendOf = (today: FacturaA | undefined, atEmission?: FacturaA) =>
    dataOf(
      issue({
        config: configWith({ emisor: { ...EMISOR, facturaA: today } }),
        record: recordWith({ extras: issuerExtras({ ...EMISOR, facturaA: atEmission }) }),
      }),
    ).leyendaLetra;

  it('guardada al emitir, va aunque la config de hoy diga otra cosa', () => {
    expect(legendOf(undefined, 'cbu-informada')).toBe('PAGO EN CBU INFORMADA');
    expect(legendOf('comun', 'cbu-informada')).toBe('PAGO EN CBU INFORMADA');
    expect(legendOf('sujeta-a-retencion', 'cbu-informada')).toBe('PAGO EN CBU INFORMADA');
  });

  // `comun` y sin configurar valen lo mismo, y los emitidos antes de que existiera la clave no la tienen: se corrige hoy.
  it('emitida como común, o sin nada guardado, vale la config de hoy', () => {
    expect(legendOf('cbu-informada', 'comun')).toBe('PAGO EN CBU INFORMADA');
    expect(legendOf('comun', 'comun')).toBeUndefined();
    expect(legendOf('sujeta-a-retencion', 'comun')).toBeUndefined();
    expect(legendOf('cbu-informada')).toBe('PAGO EN CBU INFORMADA');
    expect(legendOf(undefined)).toBeUndefined();
    expect(
      dataOf(issue({ config: configWith({ emisor: { ...EMISOR, facturaA: 'cbu-informada' } }) })).leyendaLetra,
    ).toBe('PAGO EN CBU INFORMADA');
  });
});

describe('issuedPdf: la condición de venta', () => {
  const config = configWith({ condicionVenta: 'cheque' });

  it('guardada, esa; guardado el emisor sin ella, no llevaba; si no, no se sabe y vale la de la config', () => {
    expect(issue({ config, record: recordWith({ condicionVenta: 'contado' }) })).toMatchObject({
      input: { saleCondition: 'contado' },
    });
    expect(issue({ config, record: recordWith({ extras: issuerExtras(EMISOR) }) })).toMatchObject({
      input: { saleCondition: null },
    });
    expect(issue({ config, record: recordWith({ extras: issuerExtras(EMISOR) }) }).missing).not.toContain(
      'condicionVenta',
    );
    expect(issue({ config, record: recordWith() }).missing).toContain('condicionVenta');
    expect(issue({ config, record: recordWith() })).toMatchObject({
      input: { saleCondition: undefined },
    });
  });
});

describe('issuedPdf: lo que falta', () => {
  it('a consumidor final sin identificar no le faltan el nombre ni el domicilio; a uno con DNI, sí', () => {
    expect(issue({ voucher: { documentNumber: 0, documentTypeCode: 99 } }).missing).toEqual([
      'descripcion',
      'condicionVenta',
    ]);
    expect(issue({ voucher: { documentNumber: 30_123_456, documentTypeCode: 96 } }).missing).toEqual([
      'descripcion',
      'receptorNombre',
      'receptorDomicilio',
      'condicionVenta',
    ]);
  });
});

describe('issuedPdf: los ítems guardados', () => {
  const ITEM = { cantidad: '2.000000', descripcion: 'Remera', enviadoAArca: false, precioUnitario: '605.000000' };

  it('van al PDF; si a uno le falta el precio, no van y falta la descripción', () => {
    const complete = issue({ record: recordWith({ items: [ITEM] }) });
    const withoutPrice = issue({ record: recordWith({ items: [{ ...ITEM, precioUnitario: undefined }] }) });

    expect(complete.result.items).toEqual([{ description: 'Remera', quantity: 2, unitPrice: 605 }]);
    expect(complete.missing).not.toContain('descripcion');
    expect(withoutPrice.result.items).toBeUndefined();
    expect(withoutPrice.missing).toContain('descripcion');
  });
});

describe('issuedPdf: lo que ARCA puede no informar', () => {
  it('sin condición de IVA del receptor (uno viejo), el PDF pone un guion', () => {
    expect(dataOf(issue({ voucher: { receiverIvaConditionCode: undefined } })).receptor.condicionIva).toBe('-');
    expect(dataOf(issue({ voucher: { receiverIvaConditionCode: 0 } })).receptor.condicionIva).toBe('-');
  });

  it('un asociado sin CUIT es del mismo emisor, y sin asociados no hay lista', () => {
    const associated = { arcaType: 1, number: 7, pointOfSale: 3 };

    const issued = issue({ voucher: { associatedVouchers: [associated] } });

    expect(issued.result.payload.CbtesAsoc).toMatchObject([{ Cuit: '20111111112', Nro: 7 }]);
    expect(dataOf(issued).cbtesAsociados).toEqual([{ fecha: undefined, numero: 7, puntoVenta: 3, tipo: 1 }]);
    expect(dataOf(issue({ voucher: { associatedVouchers: [] } })).cbtesAsociados).toBeUndefined();
  });

  it('sin CAE no hay PDF', () => {
    expect(() => dataOf(issue({ voucher: { cae: undefined } }))).toThrow('no tiene CAE');
  });
});
