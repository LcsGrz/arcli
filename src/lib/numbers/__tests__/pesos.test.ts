import { describe, expect, it } from 'vitest';

import { centsInPesos, partsInPesos } from '../pesos';

describe('centsInPesos', () => {
  it('USD 0,45 a 1450,10 son $ 652,55: el medio centavo exacto va para arriba, sin punto flotante', () => {
    // Math.round(45 * 1450.1) da 65254: el producto en punto flotante es 65254,4999…
    expect(centsInPesos(45, '1450.100000')).toBe(65_255);
    expect(centsInPesos(45, 1450.1)).toBe(65_255);
  });

  it('con 6 decimales de cotización redondea al centavo más cercano', () => {
    expect(centsInPesos(1, '0.425897')).toBe(0);
    expect(centsInPesos(2, '0.250000')).toBe(1);
    expect(centsInPesos(12_345, '1515.500000')).toBe(18_708_848);
  });

  it('en pesos (cotización 1) no cambia nada', () => {
    expect(centsInPesos(1_210_001, '1.000000')).toBe(1_210_001);
  });
});

describe('partsInPesos', () => {
  it('exento y no gravado de USD 0,01 a 1450,50: el centavo que sobra lo pierde una sola parte, y el neto queda en 0', () => {
    expect(partsInPesos({ neto: 0, exento: 1, noGravado: 1 }, '1450.500000')).toEqual({
      exento: 1451,
      neto: 0,
      noGravado: 1450,
    });
  });

  it('si redondear cada parte por su lado ya da el total, queda eso', () => {
    expect(partsInPesos({ neto: 100, iva: 21 }, '1450.100000')).toEqual({ iva: 30_452, neto: 145_010 });
  });

  it('con otro total, lo reparte: USD 1.000 + 21 % a 1452,123456 con el IVA aparte, el neto es lo que queda', () => {
    // Total $ 1.757.069,38176 → 175.706.938; IVA $ 304.945,92576 → 30.494.593; neto exacto 145.212.345,6.
    expect(partsInPesos({ neto: 100_000 }, '1452.123456', 175_706_938 - 30_494_593)).toEqual({ neto: 145_212_345 });
  });

  it('cuatro partes de un centavo a 0,5: el total es 2 y van a las dos primeras, ninguna negativa', () => {
    expect(partsInPesos({ exento: 1, iva: 1, neto: 1, noGravado: 1 }, '0.500000')).toEqual({
      exento: 1,
      iva: 1,
      neto: 0,
      noGravado: 0,
    });
  });

  it('un total que no sale de redondear las partes es un error de programación', () => {
    expect(() => partsInPesos({ neto: 100 }, '1450.100000', 145_012)).toThrow('no sale de redondear las partes');
  });

  // Solo suben las que tienen resto: una exacta o en 0 quedaría a un centavo entero de su conversión.
  it('un centavo de más no lo absorbe una parte exacta ni una en 0: también es error', () => {
    expect(() => partsInPesos({ exento: 1, neto: 0 }, '1.500000', 3)).toThrow('no sale de redondear las partes');
    expect(() => partsInPesos({ iva: 21, neto: 100 }, '1.000000', 122)).toThrow('no sale de redondear las partes');
  });
});
