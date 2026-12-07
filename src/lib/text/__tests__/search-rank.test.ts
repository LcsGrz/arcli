import { describe, expect, it } from 'vitest';

import { containsSearchWords, searchRank, sortBySearchRank } from '../search';

/*
 * Revisión de #375 (CI de los e2e): "factura c" coincide con las tres facturas (la "c" está en "factura") y marcaba la
 * primera, la A. El orden pone primero las que tienen cada palabra entera o al comienzo de una palabra.
 */

const INVOICES = ['Factura A', 'Factura B', 'Factura C', 'Factura de crédito electrónica A'];
const ranked = (texts: readonly string[], term: string) =>
  sortBySearchRank(
    texts.filter((text) => containsSearchWords(text, term)),
    (text) => text,
    term,
  );

describe('searchRank', () => {
  it('una palabra entera suma 2, el comienzo de una 1 y adentro de otra 0', () => {
    expect(searchRank('Factura C', 'c')).toBe(2);
    expect(searchRank('Factura C', 'fac')).toBe(1);
    expect(searchRank('Factura A', 'c')).toBe(0);
    expect(searchRank('Factura C', 'factura c')).toBe(4);
  });

  it('un número escrito se compara también sin los ceros de adelante', () => {
    expect(searchRank('00003-00000012', '12')).toBe(2);
    expect(searchRank('00003-00000012', '1')).toBe(1);
    expect(searchRank('00003-00000012', '00000012')).toBe(2);
    expect(searchRank('$ 1.120', '12')).toBe(1);
  });

  it('sin mayúsculas ni tildes, y los signos separan palabras', () => {
    expect(searchRank('Nota de crédito C', 'credito c')).toBe(4);
    expect(searchRank('Dólares canadienses (CAD)', 'cad')).toBe(2);
  });
});

describe('sortBySearchRank', () => {
  it('"factura c" pone primera la Factura C, y "factura a" la A', () => {
    expect(ranked(INVOICES, 'factura c')[0]).toBe('Factura C');
    expect(ranked(INVOICES, 'factura a')[0]).toBe('Factura A');
  });

  it('no cambia cuáles coinciden, solo el orden; las que empatan quedan como venían', () => {
    // La FCE A va antes que la A y la B: su "c" es el comienzo de "crédito".
    expect(ranked(INVOICES, 'factura c')).toEqual([
      'Factura C',
      'Factura de crédito electrónica A',
      'Factura A',
      'Factura B',
    ]);
    expect(ranked(INVOICES, 'factura')).toEqual(INVOICES);
  });
});
