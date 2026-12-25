import { describe, expect, it } from 'vitest';

import { parseBillingItems } from '../billing.items';

const ITEM = { description: 'Remera', quantity: 1, unitPrice: 1 };

describe('ítems de A, B y C', () => {
  it.each([
    ['la descripción', { description: 'Talle S|M' }],
    ['el código', { code: 'A|1' }],
    ['la unidad', { unit: 'kg|caja' }],
  ])('no aceptan "|" en %s: separa las partes de `--item`', (_where, part) => {
    expect(() => parseBillingItems([{ ...ITEM, ...part }])).toThrow(/no puede llevar "\|"/);
  });
});
