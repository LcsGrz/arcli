import { describe, expect, it } from 'vitest';

import { findItem, normalizeItem, searchItems } from '../item-rules';
import type { ItemData } from '../item-store';

import { itemData, storedItem } from './items.fixtures';

const thrown = (work: () => unknown): unknown => {
  try {
    work();
  } catch (error) {
    return error;
  }

  throw new Error('no hubo error');
};

describe('normalizeItem', () => {
  it('guarda la moneda como código de ARCA, el alias normalizado y los textos en una línea', () => {
    expect(
      normalizeItem(
        itemData({
          alias: ' Remera Niño ',
          codigo: ' REM-1 ',
          descripcion: ' Remera\nlisa ',
          moneda: 'usd',
          unidad: ' kg ',
        }),
      ),
    ).toEqual({
      alias: 'remera nino',
      codigo: 'REM-1',
      descripcion: 'Remera lisa',
      moneda: 'DOL',
      precio: 15000,
      unidad: 'kg',
    });
  });

  it.each([
    ['kilos', 'kg'],
    ['Kg', 'kg'],
    ['hs', 'hora'],
    ['Unidades', 'unidad'],
    ['u', 'unidad'],
    ['7', 'unidad'],
    ['m2', 'm²'],
    ['docenas', 'docena'],
    ['Bolsas de 25 kg', 'Bolsas de 25 kg'],
  ])('la unidad "%s" se guarda "%s"', (unidad, expected) => {
    expect(normalizeItem(itemData({ unidad })).unidad).toBe(expected);
  });

  it('el precio puede ser 0 y llegar al importe más grande que recibe ARCA', () => {
    expect(normalizeItem(itemData({ precio: 0 })).precio).toBe(0);
    expect(normalizeItem(itemData({ precio: 9_999_999_999_999.99 })).precio).toBe(9_999_999_999_999.99);
  });

  it.each<[string, Partial<ItemData>]>([
    ['una descripción vacía', { descripcion: ' ' }],
    ['una descripción con |', { descripcion: 'Remera | lisa' }],
    ['un precio negativo', { precio: -1 }],
    ['un precio con más de 2 decimales', { precio: 1.234 }],
    ['un precio que ARCA no recibe', { precio: 10_000_000_000_000 }],
    ['un alias de solo números, que se confunde con una cantidad', { alias: '12' }],
    ['un alias con @', { alias: '@remera' }],
    ['un alias con |', { alias: 'remera|lisa' }],
    ['una moneda que no es un código', { moneda: 'dolares' }],
    ['una seña', { unidad: 'Seña' }],
    ['una seña, con el código de ARCA', { unidad: '97' }],
    ['una bonificación', { unidad: 'bonificaciones' }],
    ['una bonificación, con el código de ARCA', { unidad: '99' }],
  ])('no guarda %s', (_name, overrides) => {
    expect(thrown(() => normalizeItem(itemData(overrides)))).toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
  });
});

describe('findItem y searchItems', () => {
  const remera = storedItem({ alias: 'remera', codigo: 'REM-1' });
  const estampada = storedItem({ descripcion: 'Remera estampada' });
  const pesos = storedItem({ alias: 'curso ars', descripcion: 'Curso de fotografía' });
  const dolares = storedItem({ descripcion: 'Curso de fotografía', moneda: 'DOL' });
  const items = [remera, estampada, pesos, dolares];

  it.each([
    ['el alias', 'REMERA', remera],
    ['el alias con @, que acá sobra', '@remera', remera],
    ['la descripción con @', '@Remera estampada', estampada],
    ['la descripción entera, sin tildes ni mayúsculas', 'remera  ESTAMPADA', estampada],
    ['el id', dolares.id.toUpperCase(), dolares],
  ])('lo encuentra por %s', (_name, ref, expected) => {
    expect(findItem(items, ref)).toBe(expected);
  });

  it('si el texto es el alias de uno y la descripción de otro, gana el alias', () => {
    const other = storedItem({ descripcion: 'Remera' });

    expect(findItem([other, remera], 'Remera')).toBe(remera);
    expect(findItem([other, remera], other.id)).toBe(other);
  });

  it('con una descripción repetida no elige: los nombra con su alias o su id', () => {
    expect(thrown(() => findItem(items, 'curso de fotografia'))).toMatchObject({
      code: 'INPUT_VALIDATION_ERROR',
      details: {
        items: [
          { alias: 'curso ars', descripcion: 'Curso de fotografía', id: pesos.id },
          { alias: null, descripcion: 'Curso de fotografía', id: dolares.id },
        ],
      },
      suggestion: expect.stringContaining(dolares.id) as string,
    });
  });

  it.each(['remer', '@remer'])('si "%s" no está, sugiere los parecidos', (ref) => {
    expect(thrown(() => findItem(items, ref))).toMatchObject({
      code: 'ITEM_NOT_FOUND',
      suggestion: expect.stringContaining('Remera lisa (remera)') as string,
    });
  });

  it('busca cada palabra en la descripción, el alias y el código; sin texto, todos', () => {
    expect(searchItems(items, 'rem')).toEqual([remera, estampada]);
    expect(searchItems(items, 'rem-1')).toEqual([remera]);
    expect(searchItems(items, '@rem-1')).toEqual([remera]);
    expect(searchItems(items, 'fotografia ars')).toEqual([pesos]);
    expect(searchItems(items)).toEqual(items);
  });
});
