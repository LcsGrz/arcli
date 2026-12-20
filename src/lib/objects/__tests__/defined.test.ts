import { describe, expect, it } from 'vitest';

import { defined } from '../defined';

describe('defined', () => {
  it('saca solo las claves en undefined', () => {
    expect(defined({ a: 1, b: undefined, c: null, d: '', e: 0 })).toStrictEqual({ a: 1, c: null, d: '', e: 0 });
    expect(Object.keys(defined({ a: undefined }))).toStrictEqual([]);
  });
});
