import { describe, expect, it } from 'vitest';

import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import type { VoucherShortcut } from '../../catalog/voucher-kind.types';
import { VOUCHER_KIND_MAP, VOUCHER_SHORTCUTS } from '../../catalog/voucher-kind-map';
import type { IssuedVoucher } from '../../vouchers/voucher-history';
import {
  annulsWholeInvoice,
  canComputeDifference,
  canPrefillNewInvoice,
  correctionDifference,
  correctionPlan,
  correctionProblems,
  expectedTotalProblem,
} from '../correction';

const ALL = { creditNote: true, debitNote: true, repeat: true };
const EVERY_PROBLEM = ['de-mas', 'de-menos', 'cliente', 'detalle', 'no-correspondia'];

const VOUCHER: IssuedVoucher = {
  cae: '76000000000001',
  concept: 2,
  date: '20261105',
  documentNumber: 20111111112,
  documentTypeCode: 80,
  emissionType: 'CAE',
  ivaAmount: 21,
  netAmount: 100,
  number: 1,
  result: 'A',
  total: 121,
};

describe('la tabla de correcciones', () => {
  it.each([
    ['de-mas', { annuls: false, note: 'credito' }],
    ['de-menos', { annuls: false, note: 'debito' }],
    ['cliente', { annuls: true, newInvoice: 'cliente', note: 'credito' }],
    ['detalle', { annuls: true, newInvoice: 'detalle', note: 'credito' }],
    ['no-correspondia', { annuls: true, note: 'credito' }],
  ] as const)('%s', (problem, plan) => {
    expect(correctionPlan(problem)).toEqual(plan);
  });
});

describe('qué se puede corregir', () => {
  const corrected: readonly VoucherShortcut[] = ['fa', 'fb', 'fc'];

  it.each(VOUCHER_SHORTCUTS)('%s: solo las facturas A, B y C', (shortcut) => {
    expect(correctionProblems(VOUCHER_KIND_MAP[shortcut], ALL)).toEqual(
      corrected.includes(shortcut) ? EVERY_PROBLEM : [],
    );
  });

  it('la factura E también', () => {
    expect(correctionProblems(EXPORT_VOUCHER_KIND, ALL)).toEqual(EVERY_PROBLEM);
  });

  it('sin la nota que haría falta, esa opción no sale', () => {
    expect(correctionProblems(VOUCHER_KIND_MAP.fc, { ...ALL, creditNote: false })).toEqual(['de-menos']);
    expect(correctionProblems(VOUCHER_KIND_MAP.fc, { ...ALL, debitNote: false })).not.toContain('de-menos');
  });

  it('sin poder repetirla no hay factura nueva, salvo en la E con otro cliente, que se emite aparte', () => {
    const actions = { ...ALL, repeat: false };

    expect(correctionProblems(VOUCHER_KIND_MAP.fc, actions)).toEqual(['de-mas', 'de-menos', 'no-correspondia']);
    expect(correctionProblems(EXPORT_VOUCHER_KIND, actions)).toContain('cliente');
    expect(correctionProblems(EXPORT_VOUCHER_KIND, actions)).not.toContain('detalle');
  });

  it('sin nada que hacer (sin CAE), nada', () => {
    expect(correctionProblems(VOUCHER_KIND_MAP.fc, { creditNote: false, debitNote: false, repeat: false })).toEqual([]);
  });

  it('con tributos no sale lo que anula: la nota solo puede ser parcial', () => {
    expect(correctionProblems(VOUCHER_KIND_MAP.fa, ALL, { taxesAmount: 10 })).toEqual(['de-mas', 'de-menos']);
    expect(correctionProblems(VOUCHER_KIND_MAP.fa, ALL, { taxesAmount: 0 })).toEqual(EVERY_PROBLEM);
  });

  it('con tributos y sin nota de débito ni parcial posible, nada', () => {
    const actions = { creditNote: false, debitNote: false, repeat: true };

    expect(correctionProblems(VOUCHER_KIND_MAP.fa, actions, { taxesAmount: 10 })).toEqual([]);
  });

  it('ARCLI no arma la factura E con otro cliente', () => {
    expect(canPrefillNewInvoice('cliente', true)).toBe(false);
    expect(canPrefillNewInvoice('detalle', true)).toBe(true);
    expect(canPrefillNewInvoice('cliente', false)).toBe(true);
  });
});

describe('cuándo se calcula la diferencia', () => {
  it('con una sola alícuota, o en la C', () => {
    expect(canComputeDifference(VOUCHER, 'a')).toBe(true);
    expect(canComputeDifference({ ...VOUCHER, ivaAmount: 0, netAmount: 121 }, 'c')).toBe(true);
  });

  it.each<[string, Partial<IssuedVoucher>]>([
    [
      'con varias alícuotas',
      {
        ivaAliquots: [
          { amount: 21, base: 100, id: 5 },
          { amount: 10.5, base: 100, id: 4 },
        ],
        ivaAmount: 31.5,
        netAmount: 200,
        total: 231.5,
      },
    ],
    ['con exento', { exemptAmount: 10, total: 131 }],
    ['con no gravado', { total: 131, untaxedAmount: 10 }],
    ['con tributos', { taxesAmount: 10, total: 131 }],
    ['con una alícuota que no se deduce', { ivaAmount: 7, total: 107 }],
  ])('%s no', (_name, fields) => {
    expect(canComputeDifference({ ...VOUCHER, ...fields }, 'a')).toBe(false);
  });

  it('la resta es exacta, en los dos sentidos', () => {
    expect(correctionDifference(100.3, 100.1)).toBe(0.2);
    expect(correctionDifference(100.1, 100.3)).toBe(0.2);
  });

  it('de más pide un total menor; de menos, uno mayor', () => {
    expect(expectedTotalProblem('credito', 100, 80)).toBeUndefined();
    expect(expectedTotalProblem('credito', 100, 100)).toContain('menor');
    expect(expectedTotalProblem('debito', 100, 120)).toBeUndefined();
    expect(expectedTotalProblem('debito', 100, 80)).toContain('mayor');
  });

  it('la factura nueva solo si la nota la anuló entera', () => {
    expect(annulsWholeInvoice(100.5, 100.5)).toBe(true);
    expect(annulsWholeInvoice(100, 100.5)).toBe(false);
  });
});
