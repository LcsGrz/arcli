import { describe, expect, it } from 'vitest';

import { DEFAULT_THEME, resolveTheme } from '../theme.js';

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

    resolveTheme({ colors: { text: '#ffffff' }, page: { size: 'LETTER' } });

    expect(JSON.stringify(DEFAULT_THEME)).toBe(before);
  });

  it('las fuentes por defecto son Arimo, de @expo-google-fonts/arimo', () => {
    expect(Object.values(DEFAULT_THEME.fonts)).toEqual([
      expect.stringMatching(/Arimo_700Bold\.ttf$/),
      expect.stringMatching(/Arimo_400Regular_Italic\.ttf$/),
      expect.stringMatching(/Arimo_400Regular\.ttf$/),
    ]);
  });
});
