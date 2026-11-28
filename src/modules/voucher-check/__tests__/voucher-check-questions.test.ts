import { describe, expect, it } from 'vitest';

import {
  parseVoucherCheckTotal,
  parseVoucherCheckTypeCode,
  voucherCheckReceiverOptions,
} from '../voucher-check-questions';

const available = (kind: string, total: number) =>
  voucherCheckReceiverOptions(kind, total)
    .filter((option) => option.unavailable === undefined)
    .map((option) => option.document);

describe('preguntas de constatar', () => {
  it('el código de "Otro, por código" es un número de 1 a 999, y su error no habla de atajos', () => {
    expect(parseVoucherCheckTypeCode(' 051 ')).toBe('51');
    expect(() => parseVoucherCheckTypeCode('fa')).toThrow(/código de ARCA, un número de 1 a 999/);
    expect(() => parseVoucherCheckTypeCode('0')).toThrow(/^(?![\s\S]*atajo)/);
  });

  it('el importe acepta 0 y el formato argentino', () => {
    expect(parseVoucherCheckTotal('0')).toBe(0);
    expect(parseVoucherCheckTotal('1.500,50')).toBe(1500.5);
    expect(() => parseVoucherCheckTotal('1500.50')).toThrow(/El importe "1500.50" no es válido/);
  });

  it('el receptor que se puede informar sale de las reglas de WSCDC', () => {
    expect(available('fa', 100)).toEqual(['cuit']);
    expect(available('51', 100)).toEqual(['cuit']);
    expect(available('fceb', 100)).toEqual(['cuit']);
    expect(available('fb', 10_000_000)).toEqual([null, 'cuit', 'cuil', 'dni']);
    expect(available('fb', 10_000_001)).toEqual(['cuit', 'cuil', 'dni']);
    // Turismo: CUIT o DNI, no CUIL.
    expect(available('195', 100)).toEqual([null, 'cuit', 'dni']);
    // La E la decide ARCA.
    expect(available('fe', 100)).toEqual([null, 'cuit', 'cuil', 'dni']);
  });
});
