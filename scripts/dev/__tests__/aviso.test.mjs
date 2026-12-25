import { describe, expect, it } from 'vitest';

import { UI_THEME } from '../../../src/ui/theme/theme';
import { BORDERS, COLORS, PADDING, renderNotice, usesAscii, usesColor, WIDTH } from '../aviso.mjs';

const ESC = '\u001B';

describe('la caja de los avisos de bun run dev', () => {
  it('copia bordes, colores, margen y ancho del tema de src/ui', () => {
    expect(BORDERS).toEqual({
      ascii: UI_THEME.asciiBorderStyle.box,
      attention: UI_THEME.borderStyles.attention.box,
      error: UI_THEME.borderStyles.error.box,
    });
    expect(COLORS).toEqual({ danger: UI_THEME.colors.danger, warning: UI_THEME.colors.warning });
    expect(PADDING).toEqual(UI_THEME.spacing.panelPadding);
    expect(WIDTH.max).toBe(UI_THEME.widths.wide.max);
  });

  it('una advertencia va con el borde de attentionPanel y el título en mayúscula, sin color', () => {
    const box = renderNotice({ lines: ['Hola.'], title: 'Configuración real', tone: 'warning' });
    const rows = box.split('\n');

    expect(box).not.toContain(ESC);
    expect(rows[0]).toMatch(/^╭─+ CONFIGURACIÓN REAL ─+╮$/);
    expect(rows.find((row) => row.includes('Hola.'))).toMatch(/^╏ {2}Hola\. +│$/);
    expect(rows.at(-1)).toMatch(/^╰─+╯$/);
    expect(rows.every((row) => row.length === WIDTH.max)).toBe(true);
  });

  it('un error va con el borde de errorPanel y, con color, el título en rojo y negrita', () => {
    const box = renderNotice({ color: true, lines: ['Frenado.'], title: 'Solo testing', tone: 'danger' });

    expect(box).toContain(`${COLORS.danger}${ESC}[1mSOLO TESTING${ESC}[22m${ESC}[39m`);
    expect(box.split('\n').find((row) => row.includes('Frenado.'))).toMatch(/^┃/);
  });

  it('con ARCLI_ASCII usa bordes ASCII y se achica con la terminal, hasta 24 columnas', () => {
    const box = renderNotice({ ascii: true, columns: 50, lines: ['x'], title: 'Aviso', tone: 'warning' });

    expect(box.split('\n')[0]).toMatch(/^\+-+ AVISO -+\+$/);
    expect(box.split('\n')[0]).toHaveLength(50);
    expect(renderNotice({ columns: 10, lines: ['x'], title: 'A', tone: 'warning' }).split('\n')[0]).toHaveLength(24);
  });

  it.each([
    [{}, { isTTY: true }, true],
    [{}, {}, false],
    [{ FORCE_COLOR: '1', NO_COLOR: '1' }, { isTTY: true }, false],
    [{ FORCE_COLOR: '1' }, {}, true],
    [{ FORCE_COLOR: '0' }, { isTTY: true }, false],
    [{ TERM: 'dumb' }, { isTTY: true }, false],
  ])('color como en src/ui: %j en %j', (env, stream, expected) => {
    expect(usesColor(env, stream)).toBe(expected);
  });

  it('ARCLI_ASCII como en src/ui', () => {
    expect(usesAscii({ ARCLI_ASCII: ' SI ' })).toBe(true);
    expect(usesAscii({ ARCLI_ASCII: '0' })).toBe(false);
    expect(usesAscii({})).toBe(false);
  });
});
