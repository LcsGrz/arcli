import { describe, expect, it } from 'vitest';

import { COMMON_UNITS, findCommonUnit, unitForQuantity } from '../units';

describe('las unidades comunes', () => {
  it('van en el orden en que se ofrecen, cada una con su código de ARCA', () => {
    expect(COMMON_UNITS.map(({ singular, arcaCode }) => [singular, arcaCode])).toEqual([
      ['unidad', 7],
      ['hora', 98],
      ['kg', 1],
      ['gramo', 14],
      ['litro', 5],
      ['metro', 2],
      ['m²', 3],
      ['docena', 9],
      ['pack', 96],
    ]);
  });

  it('se buscan por cualquiera de sus formas, sin importar mayúsculas ni espacios', () => {
    expect(
      [' KG ', 'kilos', 'kilogramo', 'm2', 'metros cuadrados', 'hs', 'Unidades'].map(
        (text) => findCommonUnit(text)?.singular,
      ),
    ).toEqual(['kg', 'kg', 'kg', 'm²', 'm²', 'hora', 'unidad']);
    expect(findCommonUnit('sesión')).toBeUndefined();
    expect(findCommonUnit('k')).toBeUndefined();
  });

  it.each([
    ['hora', 1, 'hora'],
    ['hora', 2, 'horas'],
    ['Horas', 1, 'hora'],
    ['unidades', 1, 'unidad'],
    ['unidad', 0.5, 'unidades'],
    ['docena', 1.5, 'docenas'],
    ['kg', 1.5, 'kg'],
    ['m²', 3, 'm²'],
    // Escritas a mano, como se escribieron.
    ['kilos', 1, 'kilos'],
    ['sesión', 2, 'sesión'],
    ['m2', 2, 'm2'],
  ])('%s con cantidad %d es «%s»', (unit, quantity, expected) => {
    expect(unitForQuantity(unit, quantity)).toBe(expected);
  });
});
