import { describe, expect, it } from 'vitest';

import { at, entry, first } from '../indices';

describe('at, first y entry', () => {
  it('devuelven el elemento que está, también desde el final con un índice negativo', () => {
    expect(at(['a', 'b', 'c'], 1)).toBe('b');
    expect(at(['a', 'b', 'c'], -1)).toBe('c');
    expect(first(['a', 'b'])).toBe('a');
    expect(entry({ cuit: '20111111112' }, 'cuit')).toBe('20111111112');
  });

  it('devuelven los valores falsos que están, que no son un faltante', () => {
    expect(at([0, '', false, null], 0)).toBe(0);
    expect(at([0, '', false, null], 3)).toBeNull();
    expect(first([''])).toBe('');
    expect(entry({ total: 0 }, 'total')).toBe(0);
  });

  it('fallan con un mensaje claro cuando el elemento no está', () => {
    expect(() => at(['a'], 1)).toThrow('Falta el elemento 1: la lista tiene 1.');
    expect(() => at(['a'], -2)).toThrow('Falta el elemento -2: la lista tiene 1.');
    expect(() => first([])).toThrow('Falta el elemento 0: la lista tiene 0.');
    expect(() => entry({}, 'cuit')).toThrow('Falta la clave cuit.');
  });
});
