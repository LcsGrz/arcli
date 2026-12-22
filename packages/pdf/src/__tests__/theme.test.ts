import { describe, expect, it } from 'vitest';

import { DEFAULT_THEME, type PdfThemeOverrides, resolveTheme } from '../theme.js';

describe('resolveTheme', () => {
  it('sin cambios devuelve el tema por defecto', () => {
    expect(resolveTheme()).toEqual(DEFAULT_THEME);
  });

  it('mezcla parte por parte: lo que no llega sale del tema por defecto', () => {
    const theme = resolveTheme({
      colors: { border: '#1f4e79' },
      sizes: { total: 12 },
      texts: { totals: { total: 'TOTAL:' } },
    });

    expect(theme.colors).toEqual({ ...DEFAULT_THEME.colors, border: '#1f4e79' });
    expect(theme.sizes).toEqual({ ...DEFAULT_THEME.sizes, total: 12 });
    expect(theme.texts.totals).toEqual({ ...DEFAULT_THEME.texts.totals, total: 'TOTAL:' });
    expect(theme.texts.columns).toBe(DEFAULT_THEME.texts.columns);
  });

  it('las listas y las fuentes se reemplazan enteras', () => {
    const font = Buffer.from('fuente');
    const theme = resolveTheme({ fonts: { bold: font }, texts: { taxes: { rows: ['Impuestos Internos'] } } });

    expect(theme.fonts.bold).toBe(font);
    expect(theme.fonts.regular).toBe(DEFAULT_THEME.fonts.regular);
    expect(theme.texts.taxes.rows).toEqual(['Impuestos Internos']);
  });

  it('no cambia el tema por defecto', () => {
    const before = JSON.stringify(DEFAULT_THEME);

    resolveTheme({ colors: { text: '#333333' }, page: { size: 'LETTER' } });

    expect(JSON.stringify(DEFAULT_THEME)).toBe(before);
  });

  it('las fuentes por defecto son Arimo, de @expo-google-fonts/arimo', () => {
    expect(Object.values(DEFAULT_THEME.fonts)).toEqual([
      expect.stringMatching(/Arimo_700Bold\.ttf$/),
      expect.stringMatching(/Arimo_400Regular_Italic\.ttf$/),
      expect.stringMatching(/Arimo_400Regular\.ttf$/),
    ]);
  });

  it.each<[string, PdfThemeOverrides, RegExp]>([
    ['el texto blanco', { colors: { text: '#ffffff' } }, /colors\.text \(#ffffff\) no se lee sobre el papel.* es 1 /],
    ['un gris claro', { colors: { text: '#999' } }, /colors\.text \(#999\) no se lee/],
    ['el nombre de ARCA muy claro', { colors: { secondary: '#eeeeee' } }, /colors\.secondary/],
    ['un encabezado de tabla oscuro', { colors: { tableHeader: '#1f4e79' } }, /sobre colors\.tableHeader/],
    ['un color que no es hexadecimal', { colors: { text: 'white' } }, /colors\.text es "white".*hexadecimal/],
    ['un importe diminuto', { sizes: { total: 1 } }, /sizes\.total es 1 .* entre 6 y 16\.5/],
    ['un cuerpo que no es un número', { sizes: { table: Number.NaN } }, /sizes\.table/],
    ['un cuerpo enorme', { sizes: { table: 40 } }, /sizes\.table/],
    ['renglones encimados', { lineHeight: 0.2 }, /lineHeight/],
    ['márgenes que sacan los datos de la hoja', { page: { margin: -50 } }, /page\.margin/],
    ['un detalle que pisa el pie', { page: { bottomMargin: 0 } }, /page\.bottomMargin/],
    ['bordes que tapan', { lines: { border: 30 } }, /lines\.border/],
    ['una conversión sin la cotización', { texts: { conversion: 'En pesos:' } }, /\{cotizacion\}/],
  ])('rechaza %s', (_, overrides, message) => {
    expect(() => resolveTheme(overrides)).toThrow(message);
  });

  it('acepta un tema de otro color que se lee', () => {
    expect(resolveTheme({ colors: { tableHeader: '#dbe7f3', text: '#1f3a57' } }).colors.text).toBe('#1f3a57');
  });
});
