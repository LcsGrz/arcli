import { describe, expect, it } from 'vitest';

import { findMissingCharacters } from '../index.js';
import { DEFAULT_THEME } from '../theme.js';
import type { InvoicePdfData } from '../types.js';

import { FAMILIES } from './fixtures.js';

const DATA = FAMILIES['factura-c'];

function withTexts(razonSocial: string, ...descripciones: string[]): InvoicePdfData {
  return {
    ...DATA,
    items: descripciones.map((descripcion) => ({
      cantidad: 1,
      descripcion,
      precioUnitario: 1,
      subtotal: 1,
      unidadMedida: 'unidad',
    })),
    receptor: { ...DATA.receptor, razonSocial },
  };
}

describe('findMissingCharacters', () => {
  it('no encuentra nada en los comprobantes de ejemplo', () => {
    for (const data of Object.values(FAMILIES)) {
      expect(findMissingCharacters(data)).toEqual([]);
    }
  });

  it('dice qué caracteres faltan y en qué dato, sin repetir', () => {
    expect(findMissingCharacters(withTexts('王芳 y 王', 'Clase', 'Torta 😀', 'مرحبا'))).toEqual([
      { characters: ['😀'], field: 'items.1.descripcion' },
      { characters: ['م', 'ر', 'ح', 'ب', 'ا'], field: 'items.2.descripcion' },
      { characters: ['王', '芳'], field: 'receptor.razonSocial' },
    ]);
  });

  it('un emoji compuesto es un solo carácter', () => {
    expect(findMissingCharacters(withTexts('👨\u200d👩\u200d👧'))).toEqual([
      { characters: ['👨\u200d👩\u200d👧'], field: 'receptor.razonSocial' },
    ]);
  });

  it.each([
    ['™️', 'Marca\u2122\ufe0f'],
    ['U+200B', 'uno\u200bdos'],
    ['U+FEFF', '\ufeffuno'],
    ['U+00AD', 'uno\u00addos'],
    ['U+2060', 'uno\u2060dos'],
    ['U+200D y selectores sueltos', 'a\u200d\ufe0eb'],
  ])('lo que no se dibuja no falta: %s', (_name, text) => {
    expect(findMissingCharacters(withTexts(text, text))).toEqual([]);
  });

  it('un emoji con selector de variante sigue faltando', () => {
    expect(findMissingCharacters(withTexts('Torta \u{1f382}\ufe0f'))).toEqual([
      { characters: ['\u{1f382}\ufe0f'], field: 'receptor.razonSocial' },
    ]);
  });

  it.each(['Łódź Żółć', 'Жуков', 'Ωμέγα', 'שלום', 'Muñoz & Pérez <“x”> – € 5°', 'Jose\u0301', 'uno\ndos'])(
    'dibuja %s',
    (text) => {
      expect(findMissingCharacters(withTexts(text, text))).toEqual([]);
    },
  );

  it('mira las fuentes del tema que se use', () => {
    const { regular } = DEFAULT_THEME.fonts;

    expect(findMissingCharacters(withTexts('王 Ñ'), { theme: { fonts: { bold: regular } } })).toEqual([
      { characters: ['王'], field: 'receptor.razonSocial' },
    ]);
  });
});
