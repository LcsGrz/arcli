import { describe, expect, it } from 'vitest';

import { storedRecord } from '../../../testing/voucher-record-stores';
import { billingResult } from '../../vouchers/__tests__/voucher-record.fixtures';
import type { IssuedVoucher } from '../../vouchers/voucher-history';
import {
  issuedVoucherFromRecord,
  recordFromBillingEmission,
  recordFromIssuedVoucher,
} from '../../vouchers/voucher-record.mapping';
import { type AssociatedField, compareAssociated } from '../billing.associated-lookup';

/*
 * LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Notas y Núcleo; decisión 11): el asociado de una nota A, B, C o FCE
 * que salió de lo guardado se verifica en ARCA en la vista previa. `compareAssociated(guardado, arca)` dice en qué
 * difieren de lo que la nota usa: CAE, fecha, receptor, condición de IVA, moneda y cotización, importes y concepto. Sin
 * diferencias, `[]`. Lo demás (vencimiento del CAE, observaciones, resultado, período del servicio), lo que ARCA no
 * informa y las alícuotas (la base no las reescribe en un registro completo) no cuentan: si no, el aviso se repetiría
 * en cada nota.
 */

/** Una factura A a un responsable inscripto, con IVA 21 %, como la da ARCA. */
const ARCA_INVOICE: IssuedVoucher = {
  cae: '86400940834693',
  caeExpiration: '20261120',
  concept: 2,
  currency: 'PES',
  date: '20261110',
  documentNumber: 30709965812,
  documentTypeCode: 80,
  emissionType: 'CAE',
  exchangeRate: 1,
  ivaAliquots: [{ amount: 21, base: 100, id: 5 }],
  ivaAmount: 21,
  netAmount: 100,
  number: 14,
  receiverIvaConditionCode: 1,
  result: 'A',
  serviceFrom: '20261101',
  serviceTo: '20261110',
  total: 121,
};

/** Lo mismo, guardado en la base y leído de vuelta. */
function savedOf(voucher: IssuedVoucher): IssuedVoucher {
  return issuedVoucherFromRecord(
    storedRecord(recordFromIssuedVoucher(voucher, { puntoVenta: 3, tipo: 1 }), '2026-11-18T15:00:00.000Z'),
  );
}

describe('compareAssociated (LIBRO-1 PR 3b)', () => {
  it('lo guardado de ARCA, leído de la base, coincide con ARCA', () => {
    expect(compareAssociated(savedOf(ARCA_INVOICE), ARCA_INVOICE)).toEqual([]);
  });

  it('también en dólares con cotización, con exento, no gravado y tributos', () => {
    const odd: IssuedVoucher = {
      ...ARCA_INVOICE,
      currency: 'DOL',
      exchangeRate: 1174.605,
      exemptAmount: 10.5,
      ivaAliquots: [
        { amount: 21, base: 100, id: 5 },
        { amount: 5.25, base: 50, id: 4 },
      ],
      ivaAmount: 26.25,
      netAmount: 150,
      taxes: [{ amount: 3, base: 150, id: 99, rate: 2 }],
      taxesAmount: 3,
      total: 196.75,
      untaxedAmount: 7,
    };

    expect(compareAssociated(savedOf(odd), odd)).toEqual([]);
  });

  it.each<[AssociatedField, Partial<IssuedVoucher>]>([
    ['cae', { cae: '86400940834694' }],
    ['date', { date: '20261109' }],
    ['receiver', { documentNumber: 20111111112 }],
    ['receiver', { documentNumber: 0, documentTypeCode: 99 }],
    ['ivaCondition', { receiverIvaConditionCode: 6 }],
    ['currency', { currency: 'DOL' }],
    ['currency', { exchangeRate: 1450.25 }],
    ['amounts', { total: 242 }],
    ['amounts', { netAmount: 90 }],
    ['amounts', { ivaAmount: 20 }],
    ['amounts', { exemptAmount: 5 }],
    ['amounts', { untaxedAmount: 5 }],
    ['amounts', { taxesAmount: 5 }],
    ['concept', { concept: 1 }],
  ])('ARCA con otro dato en %s (%o): lo dice', (field, change) => {
    expect(compareAssociated(savedOf(ARCA_INVOICE), { ...ARCA_INVOICE, ...change })).toEqual([field]);
  });

  // Revisión de mutantes de LIBRO-1 PR 3b: los bordes de la moneda y del receptor.
  it.each([
    ['con espacios en lo guardado', 'DOL ', 'DOL'],
    ['con espacios en ARCA', 'DOL', 'DOL '],
    ['en minúsculas', 'dol', 'DOL'],
  ])('la misma moneda %s no cuenta', (_case, saved, arca) => {
    expect(compareAssociated({ ...ARCA_INVOICE, currency: saved }, { ...ARCA_INVOICE, currency: arca })).toEqual([]);
  });

  it('otro tipo de documento con el mismo número es otro receptor', () => {
    expect(compareAssociated(savedOf(ARCA_INVOICE), { ...ARCA_INVOICE, documentTypeCode: 86 })).toEqual(['receiver']);
  });

  it('lo que la nota no usa no cuenta', () => {
    const arca: IssuedVoucher = {
      ...ARCA_INVOICE,
      caeExpiration: '20261121',
      observations: ['10217 El credito fiscal discriminado no corresponde'],
      result: 'O',
      serviceFrom: '20261102',
      serviceTo: '20261109',
    };

    expect(compareAssociated(savedOf(ARCA_INVOICE), arca)).toEqual([]);
  });

  it.each<[string, Partial<IssuedVoucher>]>([
    ['la condición de IVA', { receiverIvaConditionCode: undefined }],
    ['el CAE', { cae: undefined }],
    ['el concepto', { concept: undefined }],
    ['la moneda y la cotización', { currency: undefined, exchangeRate: undefined }],
    ['exento, no gravado y tributos', { exemptAmount: undefined, taxesAmount: undefined, untaxedAmount: undefined }],
  ])('ARCA no informa %s: no cuenta (la base no lo corrige)', (_what, change) => {
    expect(compareAssociated(savedOf(ARCA_INVOICE), { ...ARCA_INVOICE, ...change })).toEqual([]);
  });

  it('las alícuotas no cuentan: en un registro completo la base no las reescribe y la nota no las usa', () => {
    expect(
      compareAssociated(savedOf(ARCA_INVOICE), {
        ...ARCA_INVOICE,
        ivaAliquots: [{ amount: 10.5, base: 100, id: 4 }],
      }),
    ).toEqual([]);
    expect(compareAssociated(savedOf(ARCA_INVOICE), { ...ARCA_INVOICE, ivaAliquots: undefined })).toEqual([]);
  });

  it('varias diferencias: cada grupo una vez', () => {
    const arca: IssuedVoucher = { ...ARCA_INVOICE, date: '20261109', ivaAmount: 20, netAmount: 90, total: 110 };

    expect([...compareAssociated(savedOf(ARCA_INVOICE), arca)].sort()).toEqual(['amounts', 'date']);
  });
});

/*
 * Paridad con lo emitido (`fuente = 'emitido'`, lo común en producción): lo que se guardó al emitir, leído de la base,
 * contra lo que ARCA devuelve de esa misma emisión (FECompConsultar con lo que recibió FECAESolicitar, como en
 * src/cli/__tests__/voucher-queries.emitted-parity.test.ts, mapeado como `ArcaVoucherHistoryGateway`).
 */
describe('compareAssociated con lo emitido (LIBRO-1 PR 3b)', () => {
  type Payload = NonNullable<Parameters<typeof billingResult>[0]>;

  /** Lo que da `ArcaVoucherHistoryGateway` de FECompConsultar para esa solicitud. */
  function arcaOf(payload: Payload, options: { readonly withIvaCondition?: boolean } = {}): IssuedVoucher {
    const sent = billingResult(payload);
    const request = sent.payload;
    const withIvaCondition = options.withIvaCondition ?? true;

    return {
      associatedVouchers: [],
      cae: sent.response.cae ?? undefined,
      caeExpiration: sent.response.caeVencimiento ?? undefined,
      concept: request.Concepto,
      currency: request.MonId,
      date: request.CbteFch ?? '',
      documentNumber: request.DocNro ?? 0,
      documentTypeCode: request.DocTipo ?? 99,
      emissionType: 'CAE',
      exchangeRate: request.MonCotiz,
      exemptAmount: request.ImpOpEx ?? 0,
      ivaAliquots: (request.Iva ?? []).map((iva) => ({ amount: iva.Importe, base: iva.BaseImp, id: iva.Id })),
      ivaAmount: request.ImpIVA ?? 0,
      netAmount: request.ImpNeto ?? 0,
      number: sent.response.arcaNumber ?? 0,
      observations: [],
      optionals: [],
      paymentDueDate: request.FchVtoPago,
      ...(withIvaCondition ? { receiverIvaConditionCode: request.CondicionIVAReceptorId } : {}),
      result: 'A',
      serviceFrom: request.FchServDesde,
      serviceTo: request.FchServHasta,
      taxes: [],
      taxesAmount: request.ImpTrib ?? 0,
      total: request.ImpTotal ?? 0,
      untaxedAmount: request.ImpTotConc ?? 0,
    };
  }

  const emittedOf = (payload: Payload) =>
    issuedVoucherFromRecord(
      storedRecord(recordFromBillingEmission(billingResult(payload)), '2026-11-26T15:00:00.000Z'),
    );

  it.each<[string, Payload]>([
    ['una factura A a un responsable inscripto', {}],
    [
      'una factura B a consumidor final',
      {
        CbteTipo: 6,
        CondicionIVAReceptorId: 5,
        DocNro: 0,
        DocTipo: 99,
        ImpIVA: 21,
        ImpNeto: 100,
        ImpTotal: 121,
        Iva: [{ BaseImp: 100, Id: 5, Importe: 21 }],
      },
    ],
    [
      'una factura C sin IVA',
      { CbteTipo: 11, CondicionIVAReceptorId: 5, ImpIVA: 0, ImpNeto: 5000, ImpTotal: 5000, Iva: undefined },
    ],
    [
      'en dólares, con cotización y cobro en la misma moneda',
      {
        CanMisMonExt: 'S',
        ImpIVA: 21,
        ImpNeto: 100,
        ImpTotal: 121,
        MonCotiz: 1174.605,
        MonId: 'DOL',
        Iva: [{ BaseImp: 100, Id: 5, Importe: 21 }],
      },
    ],
    [
      'con exento y no gravado',
      {
        ImpIVA: 21,
        ImpNeto: 100,
        ImpOpEx: 10.5,
        ImpTotConc: 7,
        ImpTotal: 138.5,
        Iva: [{ BaseImp: 100, Id: 5, Importe: 21 }],
      },
    ],
    ['de productos', { Concepto: 1, FchServDesde: undefined, FchServHasta: undefined, FchVtoPago: undefined }],
  ])('%s: lo guardado al emitir coincide con ARCA', (_case, payload) => {
    expect(compareAssociated(emittedOf(payload), arcaOf(payload))).toEqual([]);
  });

  it('si ARCA no devuelve la condición de IVA del receptor, tampoco hay diferencia', () => {
    expect(compareAssociated(emittedOf({}), arcaOf({}, { withIvaCondition: false }))).toEqual([]);
  });
});
