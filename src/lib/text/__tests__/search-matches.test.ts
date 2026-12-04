import { describe, expect, it } from 'vitest';

import { findSearchMatches } from '../search';
import { titleCaseName } from '../title-case';

/** Los tramos que coinciden, como texto: para leer el test sin contar posiciones. */
const matched = (text: string, term: string) =>
  findSearchMatches(text, term).map(({ end, start }) => text.slice(start, end));

describe('findSearchMatches: lo que coincide, para resaltarlo (galería de la 2.7)', () => {
  it('cada palabra, sin mayúsculas ni tildes, en posiciones del texto original', () => {
    expect(matched('Acme Argentina SA (Acme)', 'acme')).toEqual(['Acme', 'Acme']);
    expect(matched('Juan Pérez', 'perez')).toEqual(['Pérez']);
    expect(matched('Laura Fernández', 'fern laura')).toEqual(['Laura', 'Fern']);
  });

  it('una letra con el acento aparte (NFD, como pega macOS) va entera', () => {
    const nfd = 'Pérez';

    expect(matched(nfd, 'pe')).toEqual(['Pé']);
  });

  it('las que se superponen van juntas, y sin texto no hay nada', () => {
    expect(matched('acmeacme', 'acme cmea')).toEqual(['acmeacme']);
    expect(findSearchMatches('Acme', '  ')).toEqual([]);
  });
});

describe('titleCaseName: los nombres en mayúsculas de las tablas de ARCA', () => {
  it.each([
    ['ESTADOS UNIDOS', 'Estados Unidos'],
    ['REPUBLICA DE COREA', 'Republica de Corea'],
    ['TRINIDAD Y TOBAGO', 'Trinidad y Tobago'],
    ['GUINEA-BISSAU', 'Guinea-Bissau'],
    ['EL SALVADOR', 'El Salvador'],
  ])('%s: %s', (name, expected) => {
    expect(titleCaseName(name)).toBe(expected);
  });
});
