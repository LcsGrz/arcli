import { describe, expect, it } from 'vitest';

import { expected } from '../expected';

describe('expected', () => {
  it.each([0, '', false])('devuelve el dato, también si es %j', (value) => {
    expect(expected(value, 'el dato')).toBe(value);
  });

  it.each([undefined, null])('con %j falla y dice qué falta', (value) => {
    expect(() => expected(value, 'el número')).toThrow('Error interno de ARCLI: falta el número.');
  });
});
