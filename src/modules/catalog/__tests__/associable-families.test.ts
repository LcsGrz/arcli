import { describe, expect, it } from 'vitest';

import { listAssociableFamilies } from '../associable-families';

describe('listAssociableFamilies', () => {
  it.each(['nota-credito', 'nota-debito'] as const)('una %s asocia lo mismo, sea o no de anulación', (family) => {
    const associable = ['factura', 'nota-credito', 'nota-debito', 'recibo'];

    expect(listAssociableFamilies(family, false)).toEqual(associable);
    expect(listAssociableFamilies(family, true)).toEqual(associable);
  });

  it.each([
    ['nota-credito-electronica', false, ['factura-credito-electronica']],
    ['nota-credito-electronica', true, ['factura-credito-electronica', 'nota-debito-electronica']],
    ['nota-debito-electronica', false, ['factura-credito-electronica']],
    ['nota-debito-electronica', true, ['nota-credito-electronica']],
  ] as const)('una %s, con anulación %s', (family, cancellation, associable) => {
    expect(listAssociableFamilies(family, cancellation)).toEqual(associable);
  });

  it.each(['factura', 'factura-credito-electronica', 'recibo'] as const)('una %s no asocia nada', (family) => {
    expect(listAssociableFamilies(family, true)).toEqual([]);
  });
});
