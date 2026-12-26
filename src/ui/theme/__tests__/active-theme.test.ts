import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { highlightJsonValues } from '../../primitives/renderJson';
import { codeSpans, colorize, markRow, toneText } from '../../primitives/text';
import { setActiveTheme, withTheme } from '../active-theme';
import { UI_THEME, type UiColorToken } from '../theme';

const tokens = Object.keys(UI_THEME.colors) as UiColorToken[];
const paintAll = () => tokens.map((token) => colorize('x', token)).join('\n');

function inTerminal(forceColor = '3'): void {
  vi.stubEnv('NO_COLOR', '');
  vi.stubEnv('FORCE_COLOR', forceColor);
}

afterEach(() => {
  setActiveTheme(undefined);
  vi.unstubAllEnvs();
});

describe('el tema elegido', () => {
  it('sin tema, con arcli o con uno desconocido, los colores son los de siempre', () => {
    inTerminal();
    const usual = paintAll();

    for (const name of ['arcli', 'nord', undefined]) {
      setActiveTheme(name);
      expect(paintAll()).toBe(usual);
    }

    expect(colorize('x', 'success')).toBe('\u001B[32mx\u001B[39m');
    expect(colorize('x', 'mark')).toBe('\u001B[7mx\u001B[27m');
    expect(colorize('x', 'muted')).toBe('\u001B[2mx\u001B[22m');
  });

  it.each([
    ['3', '\u001B[38;2;80;250;123mx\u001B[39m'],
    ['2', new RegExp(`^\u001B\\[38;5;\\d+mx\u001B\\[39m$`)],
    ['1', '\u001B[32mx\u001B[39m'],
  ])('con FORCE_COLOR=%s pinta con los colores que admite', (force, expected) => {
    inTerminal(force);
    setActiveTheme('dracula');

    expect(colorize('x', 'success')).toMatch(expected);
  });

  it('el fondo de una fila marcada se cierra como fondo', () => {
    inTerminal();
    setActiveTheme('dracula');

    expect(markRow('x', 2)).toBe('\u001B[48;2;68;71;90mx \u001B[49m');
  });

  it('NO_COLOR manda sobre el tema', () => {
    vi.stubEnv('NO_COLOR', '1');
    vi.stubEnv('FORCE_COLOR', '3');
    setActiveTheme('dracula');

    expect(paintAll()).toBe(tokens.map(() => 'x').join('\n'));
  });

  it.each(['3', '2', '1'])('con FORCE_COLOR=%s, lo atenuado sigue después de un color de adentro', (force) => {
    inTerminal(force);
    const { isTTY } = process.stdout;
    process.stdout.isTTY = true;
    onTestFinished(() => {
      process.stdout.isTTY = isTTY;
    });
    setActiveTheme('dracula');
    const info = colorize('b', 'info');
    const [open = ''] = colorize('', 'muted').split('\u001B[', 2).slice(1);
    const muted = `\u001B[${open}`;
    // En 16 colores es el atenuado de la terminal, que un cambio de color no apaga; con un tema de 256 o más es un
    // color, y hay que reabrirlo.
    const after = force === '1' ? info : `${info.replace('\u001B[39m', '')}${muted}`;

    expect(colorize(`a ${info} c`, 'muted')).toContain(`a ${after} c`);
    expect(codeSpans(toneText('ver `arcli temas` ya', 'muted'))).toContain('arcli temas');
  });

  it('el JSON no cambia con el tema', () => {
    inTerminal();
    const usual = highlightJsonValues('{"a": 1}');

    setActiveTheme('dracula');

    expect(highlightJsonValues('{"a": 1}')).toBe(usual);
  });

  it('withTheme pinta con otro y deja el elegido', () => {
    inTerminal();
    setActiveTheme('github');
    const chosen = colorize('x', 'success');

    expect(withTheme('dracula', () => colorize('x', 'success'))).not.toBe(chosen);
    expect(colorize('x', 'success')).toBe(chosen);
  });
});
