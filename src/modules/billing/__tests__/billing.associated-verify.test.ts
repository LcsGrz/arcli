import { describe, expect, it, vi } from 'vitest';

import { QueryCancelledError } from '../../../lib/errors/query-cancelled';
import { unreadableVoucherError, voucherQueryError } from '../../../services/arca/voucher-query-error';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { LocalDataError } from '../../local-data/local-data-error';
import { describeAssociatedVerification } from '../../local-data/local-save.presenter';
import type { IssuedVoucher } from '../../vouchers/voucher-history';
import type { ReadAssociated } from '../billing.associated-lookup';
import { verifyStoredAssociated } from '../billing.associated-verify';
import { previewBilling } from '../billing.preview';
import { billingCommandSchema } from '../billing.schemas';

/*
 * LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Notas; decisión 11): el asociado de una nota A, B, C o FCE que el
 * asistente sacó de lo guardado se verifica en ARCA con una consulta. Si coincide, sigue; si difiere, vale ARCA y se
 * guarda; si ARCA no responde, sigue con lo guardado. Lo que pasó vuelve como dato y el texto lo arma el presenter.
 */

const SAVED_AT = '2026-11-18T15:00:00.000Z';
const CLIENT_CUIT = 30709965812;

/** La factura A 3-14 como la tiene ARCA. */
const ARCA_INVOICE: IssuedVoucher = {
  cae: '86400940834693',
  concept: 2,
  currency: 'PES',
  date: '20261110',
  documentNumber: CLIENT_CUIT,
  documentTypeCode: 80,
  emissionType: 'CAE',
  exchangeRate: 1,
  ivaAliquots: [{ amount: 21, base: 100, id: 5 }],
  ivaAmount: 21,
  netAmount: 100,
  number: 14,
  receiverIvaConditionCode: 1,
  total: 121,
};

const REFERENCE = { arcaType: 1, number: 14, pointOfSale: 3 };

const stored = (voucher: IssuedVoucher): ReadAssociated => ({
  ...REFERENCE,
  stored: { savedAt: SAVED_AT },
  voucher,
});

function arca(answer: () => Promise<IssuedVoucher | undefined>) {
  return { getVoucher: vi.fn(answer) };
}

describe('verifyStoredAssociated (LIBRO-1 PR 3b)', () => {
  it('lo que no salió de la base vuelve igual, sin consultar', async () => {
    const gateway = arca(async () => ARCA_INVOICE);
    const read: ReadAssociated = { ...REFERENCE, voucher: ARCA_INVOICE };

    expect(await verifyStoredAssociated({ gateway, read })).toEqual({ read });
    expect(gateway.getVoucher).not.toHaveBeenCalled();
  });

  it('si coincide: una consulta, lo guardado sin marca y nada que guardar', async () => {
    const gateway = arca(async () => ({ ...ARCA_INVOICE, caeExpiration: '20261120', result: 'A' }));
    const records = memoryVoucherRecordStore();
    const result = await verifyStoredAssociated({ gateway, read: stored(ARCA_INVOICE), records });

    expect(gateway.getVoucher.mock.calls).toEqual([[14, 3, 1]]);
    expect(result).toEqual({
      read: { ...REFERENCE, voucher: ARCA_INVOICE },
      verification: { ...REFERENCE, kind: 'matched' },
    });
    expect(records.calls).toEqual([]);
    expect(describeAssociatedVerification({ ...REFERENCE, kind: 'matched' })).toEqual([]);
  });

  it('si difiere: vale ARCA, lo guarda como traído de ARCA y lo dice', async () => {
    const gateway = arca(async () => ARCA_INVOICE);
    const records = memoryVoucherRecordStore();
    const result = await verifyStoredAssociated({
      gateway,
      read: stored({ ...ARCA_INVOICE, date: '20261109', total: 120 }),
      records,
    });

    expect(result).toEqual({
      local: {},
      read: { ...REFERENCE, voucher: ARCA_INVOICE },
      verification: { ...REFERENCE, fields: ['date', 'amounts'], kind: 'replaced' },
    });
    expect(records.saved).toEqual([
      expect.objectContaining({ fecha: '2026-11-10', fuente: 'arca', numero: 14, puntoVenta: 3, tipo: 1 }),
    ]);
    expect(describeAssociatedVerification(result.verification!)).toEqual([
      'La factura A 00003-00000014 guardada en esta computadora no coincide con ARCA; se usa lo de ARCA.',
    ]);
  });

  it('si difiere y guardar falla, lo de ARCA igual, con el motivo como dato', async () => {
    const records = memoryVoucherRecordStore([], { save: new LocalDataError('locked', 'locked') });
    const result = await verifyStoredAssociated({
      gateway: arca(async () => ARCA_INVOICE),
      read: stored({ ...ARCA_INVOICE, cae: '86400940834694' }),
      records,
    });

    expect(result.read).toEqual({ ...REFERENCE, voucher: ARCA_INVOICE });
    expect(result.local).toEqual({ saveFailed: 'locked' });
  });

  // Revisión de mutantes de LIBRO-1 PR 3b: el reemplazo del CAE guardado vuelve como dato, para avisarlo.
  it('si difiere en el CAE y la base tenía el otro: el reemplazo vuelve como dato', async () => {
    const records = memoryVoucherRecordStore();
    const outcome = { kind: 'replaced', previousCae: '86400940834694' } as const;
    const result = await verifyStoredAssociated({
      gateway: arca(async () => ARCA_INVOICE),
      read: stored({ ...ARCA_INVOICE, cae: '86400940834694' }),
      records: { ...records, save: async () => outcome },
    });

    expect(result.local).toEqual({ conflicts: [{ cae: ARCA_INVOICE.cae, number: 14, outcome }] });
  });

  it('sin base, lo de ARCA sin guardar', async () => {
    const result = await verifyStoredAssociated({
      gateway: arca(async () => ARCA_INVOICE),
      read: stored({ ...ARCA_INVOICE, concept: 1 }),
    });

    expect(result).toEqual({
      read: { ...REFERENCE, voucher: ARCA_INVOICE },
      verification: { ...REFERENCE, fields: ['concept'], kind: 'replaced' },
    });
  });

  it.each([
    ['no responde', new Error('socket hang up'), 'socket hang up'],
    [
      'contesta con un error',
      voucherQueryError({ errors: [{ code: 600, msg: 'ValidacionDeToken' }], number: 14, pointOfSale: 3 }),
      '600 ValidacionDeToken',
    ],
    ['no se puede leer', unreadableVoucherError({ cae: '86400940834693', number: 14, pointOfSale: 3 }), undefined],
  ])('si ARCA %s: sigue con lo guardado, sin marca, y lo dice', async (_case, error, reason) => {
    const records = memoryVoucherRecordStore();
    const saved = { ...ARCA_INVOICE, date: '20261109' };
    const result = await verifyStoredAssociated({
      gateway: arca(async () => {
        throw error;
      }),
      read: stored(saved),
      records,
    });

    expect(result.read).toEqual({ ...REFERENCE, voucher: saved });
    expect(result.verification).toMatchObject({ ...REFERENCE, kind: 'unverified' });
    expect(records.calls).toEqual([]);

    if (reason) {
      expect(result.verification).toMatchObject({ reason: expect.stringContaining(reason) });
    }

    expect(describeAssociatedVerification(result.verification!)).toEqual([
      expect.stringMatching(
        /^No se pudo verificar en ARCA la factura A 00003-00000014 \(.+\); se usa lo guardado en esta computadora\.$/,
      ),
    ]);
  });

  it('Ctrl+C mientras verifica: la cancelación sigue de largo, no es "ARCA no respondió"', async () => {
    const cancelled = new QueryCancelledError();
    const records = memoryVoucherRecordStore();

    await expect(
      verifyStoredAssociated({
        gateway: arca(async () => {
          throw cancelled;
        }),
        read: stored(ARCA_INVOICE),
        records,
      }),
    ).rejects.toBe(cancelled);
    expect(records.calls).toEqual([]);
  });

  it('si ARCA no lo tiene: sin asociado leído, para que la vista previa aplique sus reglas', async () => {
    const result = await verifyStoredAssociated({
      gateway: arca(async () => undefined),
      read: stored(ARCA_INVOICE),
    });

    expect(result).toEqual({ read: undefined, verification: { ...REFERENCE, kind: 'missing' } });
    expect(describeAssociatedVerification(result.verification!)).toEqual([]);
  });
});

// Revisión de mutantes de LIBRO-1 PR 3b: los bordes del texto del aviso.
describe('describeAssociatedVerification', () => {
  it('saca solo el punto final del motivo, no los de adentro', () => {
    expect(
      describeAssociatedVerification({
        ...REFERENCE,
        kind: 'unverified',
        reason: 'getaddrinfo ENOTFOUND servicios1.afip.gov.ar.',
      }),
    ).toEqual([
      'No se pudo verificar en ARCA la factura A 00003-00000014 (getaddrinfo ENOTFOUND servicios1.afip.gov.ar); se usa lo guardado en esta computadora.',
    ]);
  });

  it('un tipo que ARCLI no conoce se nombra "el comprobante"', () => {
    expect(
      describeAssociatedVerification({ ...REFERENCE, arcaType: 999, kind: 'unverified', reason: 'socket hang up' }),
    ).toEqual([
      'No se pudo verificar en ARCA el comprobante 00003-00000014 (socket hang up); se usa lo guardado en esta computadora.',
    ]);
  });
});

describe('previewBilling con un asociado guardado sin verificar (LIBRO-1 PR 3b)', () => {
  it('no lo toma como respuesta de ARCA: lo consulta', async () => {
    const getVoucher = vi.fn(async () => ARCA_INVOICE);
    const input = billingCommandSchema.parse({
      associatedVoucher: { numero: 14, puntoVenta: 3, shortcut: 'fa' },
      concept: 'servicios',
      documentNumber: CLIENT_CUIT,
      documentType: 'cuit',
      ivaCondition: 'responsable-inscripto',
      ivaRate: '21',
      shortcut: 'nca',
      totalAmount: 50,
    });
    const preview = previewBilling({
      associated: stored({ ...ARCA_INVOICE, total: 10 }),
      clock: { now: () => new Date('2026-11-18T15:00:00.000Z') },
      gateways: {
        billing: { getQuotation: vi.fn(async () => 1) },
        fce: { getObligation: vi.fn() },
        fceRegistry: { getVoucherState: vi.fn(async () => 'Aceptado' as const) },
        history: { getLastNumber: vi.fn(async () => 14), getVoucher },
        padron: { getTaxpayer: vi.fn(async () => null) },
      },
      plan: { inputIndexes: [1], inputs: [input], invalidItems: [], isBatch: false, total: 1 },
      runtime: {
        config: { emisor: {}, verificarFce: false },
        cuit: 20111111112,
        environment: 'produccion',
        pointOfSale: 3,
      },
    });

    // Con lo guardado (total 10) la NC por 50 lo superaría; con lo de ARCA (121), no.
    await expect(preview).resolves.toHaveLength(1);
    expect(getVoucher).toHaveBeenCalledOnce();
  });
});
