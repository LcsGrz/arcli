import { describe, expect, it } from 'vitest';

import { storedRecord } from '../../../testing/voucher-record-stores';
import type { IssuedVoucher } from '../../vouchers/voucher-history';
import { issuedVoucherFromRecord, recordFromIssuedVoucher } from '../../vouchers/voucher-record.mapping';
import * as associatedLookup from '../billing.associated-lookup';

/*
 * LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Notas y Núcleo; decisión 11): el asociado de una nota A, B, C o FCE
 * que salió de lo guardado se verifica en ARCA en la vista previa. `compareAssociated(guardado, arca)` dice en qué
 * difieren de lo que la nota usa: CAE, fecha, receptor, condición de IVA, moneda y cotización, importes, alícuotas y
 * concepto. Sin diferencias, `[]`. Lo demás (vencimiento del CAE, observaciones, resultado, período del servicio) no
 * cuenta.
 *
 * La firma queda fijada acá; mientras no esté exportada, `compareAssociated` falla diciendo que falta. Al implementarla,
 * se importa directo y el accesor se borra.
 */

/** Los datos del asociado que usa la nota, uno por grupo del criterio 4. */
type AssociatedField =
  'amounts' | 'cae' | 'concept' | 'currency' | 'date' | 'ivaAliquots' | 'ivaCondition' | 'receiver';

type CompareAssociated = (saved: IssuedVoucher, arca: IssuedVoucher) => readonly AssociatedField[];

function compareAssociated(saved: IssuedVoucher, arca: IssuedVoucher): readonly AssociatedField[] {
  const planned = (associatedLookup as unknown as { readonly compareAssociated?: CompareAssociated }).compareAssociated;

  if (typeof planned !== 'function') {
    throw new Error('compareAssociated no está exportada desde billing.associated-lookup.ts (LIBRO-1 PR 3b)');
  }

  return planned(saved, arca);
}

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
  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails('lo guardado de ARCA, leído de la base, coincide con ARCA', () => {
    expect(compareAssociated(savedOf(ARCA_INVOICE), ARCA_INVOICE)).toEqual([]);
  });

  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails('también en dólares con cotización, con exento, no gravado y tributos', () => {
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

  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails.each<[AssociatedField, Partial<IssuedVoucher>]>([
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
    ['ivaAliquots', { ivaAliquots: [{ amount: 10.5, base: 100, id: 4 }] }],
    ['ivaAliquots', { ivaAliquots: undefined }],
    ['concept', { concept: 1 }],
  ])('ARCA con otro dato en %s (%o): lo dice', (field, change) => {
    expect(compareAssociated(savedOf(ARCA_INVOICE), { ...ARCA_INVOICE, ...change })).toEqual([field]);
  });

  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails('lo que la nota no usa no cuenta', () => {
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

  // Tests primero (LIBRO-1 PR 3b): pasa a it() al implementarlo.
  it.fails('varias diferencias: cada grupo una vez', () => {
    const arca: IssuedVoucher = { ...ARCA_INVOICE, date: '20261109', ivaAmount: 20, netAmount: 90, total: 110 };

    expect([...compareAssociated(savedOf(ARCA_INVOICE), arca)].sort()).toEqual(['amounts', 'date']);
  });
});
