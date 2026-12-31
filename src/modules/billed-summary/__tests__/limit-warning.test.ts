import { describe, expect, it, vi } from 'vitest';

import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { formatMoneyLabel } from '../../catalog/labels';
import { MemoryMonotributoStore, type SavedOwnCategory } from '../../monotributo/monotributo.store';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import { findLimitWarning, type LimitWarningInput } from '../limit-warning';

import { limitOf, NOW, voucherC, voucherE } from './billed-summary.fixtures';

/** El aviso de la vista previa cuando lo guardado más lo que se emite pasa el tope, el 23/12/2026. */

const CUIT = 20111111112;
const own = (changes: Partial<SavedOwnCategory> = {}): SavedOwnCategory => ({
  consultedOn: '20261201',
  cuit: String(CUIT),
  environment: 'produccion',
  letter: 'D',
  ...changes,
});
const pesos = (cents: number) => formatMoneyLabel(cents / 100);
const c = (totalCentavos: number, fecha = '2026-12-23', changes: Partial<StoredVoucherRecord> = {}) =>
  voucherC(1, fecha, { totalCentavos, ...changes });

const D = limitOf('D');
const K = limitOf('K');

function warningOf(
  saved: readonly StoredVoucherRecord[],
  vouchers: LimitWarningInput['vouchers'],
  { category = own(), ...changes }: { readonly category?: SavedOwnCategory | null } & Partial<LimitWarningInput> = {},
) {
  return findLimitWarning({
    config: {},
    cuit: CUIT,
    environment: 'produccion',
    now: NOW,
    openCategories: () => new MemoryMonotributoStore(category ? { ownCategory: category } : {}),
    records: memoryVoucherRecordStore(saved),
    vouchers,
    ...changes,
  });
}

describe('pasa el tope', () => {
  it('dice cuánto llevás, con cuánto quedás, el tope y que puede faltar algo', async () => {
    expect(await warningOf([c(D - 100, '2026-03-10')], [c(101)])).toBe(
      `Con lo guardado en esta computadora llevás ${pesos(D - 100)} desde el 01/01/2026; con este comprobante, ${pesos(D + 1)}. Pasa el tope de tu categoría, la D, de ${pesos(D)}. Puede faltar algo: miralo con \`arcli resumen\`.`,
    );
  });

  it('justo en el tope no dice nada', async () => {
    expect(await warningOf([c(D - 100, '2026-03-10')], [c(100)])).toBeUndefined();
  });

  it('un lote cuenta entero, con sus notas de crédito restando', async () => {
    const saved = [c(D - 100, '2026-03-10')];

    expect(await warningOf(saved, [c(60), c(60)])).toContain('con los 2 de este lote');
    expect(await warningOf(saved, [c(120), c(60, '2026-12-23', { tipo: 13 })])).toBeUndefined();
  });

  it('las notas de crédito guardadas restan y las E suman en pesos', async () => {
    const credit = c(1000, '2026-10-01', { tipo: 13 });

    expect(await warningOf([c(D, '2026-03-10'), credit], [c(1000)])).toBeUndefined();
    // USD 1.000 a 1450,50.
    expect(await warningOf([c(D - 145_050_000, '2026-03-10')], [voucherE(1, '2026-12-23')])).toBeUndefined();
    expect(await warningOf([c(D - 145_049_999, '2026-03-10')], [voucherE(1, '2026-12-23')])).toContain(
      'categoría, la D',
    );
  });

  it('el de la categoría mira el período de la recategorización; el de la más alta, los últimos 12 meses', async () => {
    // Del 24/12/2025 al 31/12/2025 cuenta solo para la más alta.
    const saved = [c(K, '2025-12-28')];

    expect(await warningOf(saved, [c(100)])).toMatch(
      /desde el 24\/12\/2025.*la categoría K, la más alta del monotributo/,
    );
    expect(await warningOf([c(D, '2025-12-28')], [c(100)])).toBeUndefined();
    expect(await warningOf([c(K, '2025-12-23')], [c(100)])).toBeUndefined();
  });

  it('`monotributo.tope` pisa el de la categoría y alcanza sin saberla', async () => {
    const config = { monotributo: { tope: 1000 } };

    expect(await warningOf([], [c(100_001)], { category: null, config })).toContain(
      `Pasa el tope de \`monotributo.tope\`, de ${pesos(100_000)}`,
    );
    expect(await warningOf([], [c(100_000)], { category: null, config })).toBeUndefined();
  });

  it('sin la categoría guardada, con el emisor monotributista, mide contra la más alta', async () => {
    const config = { emisor: { condicionIva: 'responsable-monotributo' as const } };

    expect(await warningOf([c(K, '2026-03-10')], [c(1)], { category: null, config })).toContain('categoría K');
    expect(await warningOf([c(D, '2026-03-10')], [c(1)], { category: null, config })).toBeUndefined();
  });
});

describe('no corresponde o no se sabe: silencio', () => {
  const over = [c(K, '2026-03-10')];

  it.each<[string, Parameters<typeof warningOf>[2]]>([
    ['testing', { category: own({ environment: 'testing' }), environment: 'testing' }],
    ['sin saber si es monotributista', { category: null }],
    [
      'el padrón dijo que no tiene categoría',
      { category: own({ letter: null }), config: { monotributo: { tope: 1 } } },
    ],
    ['la categoría guardada es de otro CUIT', { category: own({ cuit: '20222222223' }) }],
    ['la categoría guardada venció', { category: own({ consultedOn: '20260701' }) }],
    ['el emisor es responsable inscripto', { config: { emisor: { condicionIva: 'responsable-inscripto' } } }],
    // Pasó el corte de febrero: los topes de la tabla ya no valen.
    ['la tabla es vieja', { category: own({ consultedOn: '20270210' }), now: new Date('2027-02-10T15:00:00Z') }],
    ['la base no se puede leer', { records: memoryVoucherRecordStore([], { readPeriod: new Error('dañada') }) }],
    [
      'no se pueden abrir las categorías',
      {
        openCategories: () => {
          throw new Error('sin permiso');
        },
      },
    ],
  ])('%s', async (_name, changes) => {
    expect(await warningOf(over, [c(100)], changes)).toBeUndefined();
  });

  it('una nota de crédito o un comprobante A, sin leer la base', async () => {
    const readPeriod = vi.fn();

    for (const tipo of [13, 1]) {
      expect(await warningOf([], [c(100, '2026-12-23', { tipo })], { records: { readPeriod } })).toBeUndefined();
    }

    expect(readPeriod).not.toHaveBeenCalled();
  });
});
