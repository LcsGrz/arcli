import { describe, expect, it } from 'vitest';

import { ansi256Rgb, colorDistance, contrastRatio, ensureContrast, hexToRgb, nearestAnsi256 } from '../color';

const WHITE = hexToRgb('#ffffff');
const BLACK = hexToRgb('#000000');

describe('color', () => {
  it('lee un color hexadecimal y mide el contraste de WCAG', () => {
    expect(hexToRgb('#1a2b3c')).toEqual([26, 43, 60]);
    expect(contrastRatio(BLACK, WHITE)).toBeCloseTo(21);
    expect(contrastRatio(WHITE, BLACK)).toBeCloseTo(21);
  });

  it('un color que ya contrasta no cambia', () => {
    const color = hexToRgb('#1f2328');

    expect(ensureContrast(color, WHITE, 4.5)).toBe(color);
  });

  it.each([
    ['#777aff', '#1a1b26'],
    ['#ffee88', '#ffffff'],
    ['#9aa0a6', '#f6f2ee'],
    ['#3a3f4b', '#000000'],
  ])('lleva %s a 4,5:1 sobre %s conservando el tono', (hex, background) => {
    const fixed = ensureContrast(hexToRgb(hex), hexToRgb(background), 4.5);
    const hue = ([r, g, b]: readonly number[]) =>
      Math.atan2(Math.sqrt(3) * ((g ?? 0) - (b ?? 0)), 2 * (r ?? 0) - (g ?? 0) - (b ?? 0));

    expect(contrastRatio(fixed, hexToRgb(background))).toBeGreaterThanOrEqual(4.5);
    expect(hue(fixed)).toBeCloseTo(hue(hexToRgb(hex)), 1);
  });

  it('busca el color de 256 más parecido, también con una condición', () => {
    expect(ansi256Rgb(16)).toEqual([0, 0, 0]);
    expect(ansi256Rgb(231)).toEqual([255, 255, 255]);
    expect(ansi256Rgb(244)).toEqual([128, 128, 128]);
    expect(nearestAnsi256([255, 135, 0])).toBe(208);
    expect(nearestAnsi256(WHITE, (candidate) => contrastRatio(candidate, WHITE) >= 4.5)).not.toBe(231);
  });

  it('la distancia es 0 para el mismo color y crece con la diferencia', () => {
    expect(colorDistance(WHITE, WHITE)).toBe(0);
    expect(colorDistance(WHITE, BLACK)).toBeGreaterThan(90);
  });
});
