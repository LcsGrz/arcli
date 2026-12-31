import { describe, expect, it } from 'vitest';

import { parsePassport } from '../passport';

describe('parsePassport', () => {
  it.each([
    ['1', '1'],
    ['12345678901', '12345678901'],
    ['12.345-678 9', '123456789'],
    [123456, '123456'],
  ])('acepta %j', (raw, value) => {
    expect(parsePassport(raw)).toEqual({ ok: true, value });
  });

  it.each(['', '0', '000', '123456789012'])('rechaza %j por el largo', (raw) => {
    expect(parsePassport(raw)).toEqual({ ok: false, reason: 'debe tener de 1 a 11 dígitos' });
  });

  it.each([
    ['AAB123456', '123456'],
    ['12A34', '1234'],
    ['ABC', undefined],
    ['A123456789012', undefined],
  ])('con letras (%s), dice que ARCA solo recibe números y con qué dígitos quedaría', (raw, digits) => {
    const result = parsePassport(raw);

    expect(result).toMatchObject({ ok: false, reason: 'ARCA solo recibe los números del pasaporte, sin letras' });
    expect(result.ok ? undefined : result.digits).toBe(digits);
  });
});
