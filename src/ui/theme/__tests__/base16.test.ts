import { describe, expect, it } from 'vitest';

import { ansi256Rgb, colorDistance, contrastRatio, hexToRgb } from '../../../lib/color/color';
import { BASE16_THEMES, type Base16Theme, findBase16Theme, THEME_NAMES } from '../../../lib/themes/themes';
import { MIN_ENVIRONMENT_DISTANCE, themeColors, themeSequences } from '../base16';
import { UI_THEME, type UiColorToken } from '../theme';

const textTokens = (Object.keys(UI_THEME.colors) as UiColorToken[]).filter((token) => token !== 'mark');
const background = (theme: Base16Theme) => hexToRgb(theme.palette[0]);
/** Los que no pueden confundirse: dicen cosas distintas. */
const DISTINCT_PAIRS: ReadonlyArray<readonly [UiColorToken, UiColorToken]> = [
  ['danger', 'warning'],
  ['danger', 'success'],
  ['danger', 'neutral'],
  ['warning', 'success'],
  ['warning', 'neutral'],
  ['success', 'neutral'],
  ['warning', 'info'],
  ['warning', 'muted'],
];

describe('los temas incluidos', () => {
  it('son 10, cinco oscuros y cinco claros, más arcli', () => {
    expect(BASE16_THEMES.filter(({ variant }) => variant === 'dark')).toHaveLength(5);
    expect(BASE16_THEMES.filter(({ variant }) => variant === 'light')).toHaveLength(5);
    expect(THEME_NAMES).toHaveLength(11);
    expect(BASE16_THEMES.every(({ author, palette }) => author && palette.length === 16)).toBe(true);
  });

  it('el fondo de cada uno es claro u oscuro como dice su variante', () => {
    for (const theme of BASE16_THEMES) {
      const light = contrastRatio(background(theme), [0, 0, 0]) > contrastRatio(background(theme), [255, 255, 255]);

      expect(light, theme.name).toBe(theme.variant === 'light');
    }
  });

  describe.each(BASE16_THEMES.map((theme) => [theme.name, theme] as const))('%s', (_name, theme) => {
    it('todo token de texto llega a 4,5:1 contra el fondo, en 24 bits y en 256', () => {
      const colors = themeColors(theme);
      const sequences = themeSequences(theme, 8);

      for (const token of textTokens) {
        const index = Number(/;5;(\d+)m/.exec(sequences[token])?.[1]);

        expect(contrastRatio(colors[token], background(theme)), token).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(ansi256Rgb(index), background(theme)), `${token} en 256`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('error, aviso, éxito y texto común se distinguen, y el aviso también de info y de atenuado', () => {
      const colors = themeColors(theme);
      const sequences = themeSequences(theme, 8);
      const in256 = (token: UiColorToken) => ansi256Rgb(Number(/;5;(\d+)m/.exec(sequences[token])?.[1]));

      for (const [one, other] of DISTINCT_PAIRS) {
        expect(colorDistance(colors[one], colors[other]), `${one} y ${other}`).toBeGreaterThanOrEqual(25);
        expect(colorDistance(in256(one), in256(other)), `${one} y ${other} en 256`).toBeGreaterThanOrEqual(15);
      }
    });

    it('testing y producción se distinguen en 24 bits, 256 y 16', () => {
      const { production, testing } = themeColors(theme);

      expect(colorDistance(testing, production)).toBeGreaterThanOrEqual(MIN_ENVIRONMENT_DISTANCE);

      for (const depth of [4, 8, 24] as const) {
        const sequences = themeSequences(theme, depth);

        expect(sequences.testing).not.toBe(sequences.production);
      }
    });
  });
});

describe('la conversión de base16', () => {
  const dracula = findBase16Theme('dracula') as Base16Theme;

  it('saca cada token de su color, y mark es un fondo', () => {
    const colors = themeSequences(dracula, 24);

    expect(colors.success).toBe('\u001B[38;2;80;250;123m');
    expect(colors.neutral).toBe('\u001B[38;2;248;248;242m');
    expect(colors.mark).toBe('\u001B[48;2;68;71;90m');
  });

  it('con 16 colores usa los de la terminal, sin secuencias de 256', () => {
    const colors = themeSequences(dracula, 4);

    expect(colors.danger).toBe(UI_THEME.colors.danger);
    expect(colors.mark).toBe(UI_THEME.colors.mark);
    expect(Object.values(colors).join('')).not.toMatch(/[34]8;/);
  });

  it('un tema que deja parecidos los entornos usa los de arcli', () => {
    const palette = dracula.palette.map((color, index) => (index === 13 ? dracula.palette[9] : color));
    const colors = themeColors({ ...dracula, palette: palette as unknown as Base16Theme['palette'] });

    expect(colors.testing).toEqual([255, 135, 0]);
    expect(colors.production).toEqual([135, 215, 255]);
    expect(themeColors(dracula).testing).not.toEqual(colors.testing);
  });
});
