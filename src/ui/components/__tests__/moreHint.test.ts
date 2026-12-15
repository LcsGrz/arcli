import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { moreHint } from '../moreHint';
import { pager } from '../pager';
import { scrollHint } from '../scrollWindow';

afterEach(() => {
  vi.unstubAllEnvs();
});

function plain(ascii: '' | '1'): void {
  vi.stubEnv('NO_COLOR', '1');
  vi.stubEnv('FORCE_COLOR', '');
  vi.stubEnv('ARCLI_ASCII', ascii);
}

describe('moreHint', () => {
  it.each([
    ['Unicode', '', ['↑', '↓', '←', '→']],
    ['ARCLI_ASCII=1', '1', ['^', 'v', '<', '>']],
  ] as const)('sin color (%s), una flecha por dirección', (_name, ascii, arrows) => {
    plain(ascii);

    expect([moreHint('above'), moreHint('below'), moreHint('left'), moreHint('right')]).toEqual(arrows);
  });

  it.each([
    ['Unicode', '', ['↑ 3 más', '↓ 12 más', '← 12', '25 →']],
    ['ARCLI_ASCII=1', '1', ['^ 3 más', 'v 12 más', '< 12', '25 >']],
  ] as const)('con cantidad y texto (%s): la flecha adelante, salvo a la derecha', (_name, ascii, hints) => {
    plain(ascii);

    expect([
      moreHint('above', { hidden: 3, text: 'más' }),
      moreHint('below', { hidden: 12, text: 'más' }),
      moreHint('left', { hidden: 12 }),
      moreHint('right', { hidden: 25 }),
    ]).toEqual(hints);
  });

  it('solo texto, y la flecha del lado que se pida', () => {
    plain('');

    expect(moreHint('right', { text: 'cuota mensual' })).toBe('cuota mensual →');
    expect(moreHint('left', { text: 'límites anuales' })).toBe('← límites anuales');
    expect(moreHint('below', { arrowAt: 'end', text: 'sigue abajo' })).toBe('sigue abajo ↓');
    expect(moreHint('right', { arrowAt: 'start', hidden: 2 })).toBe('→ 2');
  });

  it('una cantidad 0 se escribe: decidir si avisar es de quien lo pone', () => {
    plain('');

    expect(moreHint('below', { hidden: 0, text: 'más' })).toBe('↓ 0 más');
  });

  it('va sin color aunque la terminal tenga', () => {
    vi.stubEnv('NO_COLOR', '');
    vi.stubEnv('FORCE_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', '');

    expect(moreHint('left', { hidden: 4 })).toBe('← 4');
  });

  it('el paginador y las listas que se desplazan lo usan', () => {
    plain('1');

    expect(scrollHint('above', 3)).toBe('  ^ 3 más');
    expect(scrollHint('below', 0)).toBe(' ');
    expect(
      pager({
        align: 'left',
        current: 10,
        marks: Array.from({ length: 30 }, (_, index) => (index === 10 ? 'o' : '.')),
        position: ['11 de 30'],
        width: 20,
      }).at(-1),
    ).toMatch(/^< \d+ .* \d+ >$/);
  });
});

const SRC = join(__dirname, '..', '..', '..');
/** Los únicos que pueden nombrar las flechas de "hay más": el componente y el tema que las define. */
const ALLOWED = new Set([join('ui', 'components', 'moreHint.ts'), join('ui', 'theme', 'theme.ts')]);

/**
 * Si un código nombra una flecha de "hay más" de cualquier forma: el nombre entre comillas o backticks (en
 * `uiSymbol('moreLeft')`, un ternario, una tabla o un template literal) o leído del tema (`symbols.moreLeft`).
 */
function namesMoreArrow(code: string): boolean {
  return (
    /['"`]more(?:Above|Below|Left|Right)['"`]/.test(code) ||
    /symbols\s*\.\s*more(?:Above|Below|Left|Right)\b/.test(code)
  );
}

function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);

    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : sourceFiles(path);
    }

    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

describe('guardián: las flechas de "hay más" salen solo de moreHint', () => {
  it.each([
    ['uiSymbol directo', "uiSymbol('moreLeft')"],
    ['un ternario', "uiSymbol(direction === 'above' ? 'moreAbove' : 'moreBelow')"],
    ['una tabla', "const ARROWS = { left: 'moreLeft' };\nuiSymbol(ARROWS[side]);"],
    ['un template literal', 'uiSymbol(`moreRight`)'],
    ['el tema', 'UI_THEME.symbols.moreBelow.unicode'],
  ])('detecta %s', (_name, code) => {
    expect(namesMoreArrow(code)).toBe(true);
  });

  it('no confunde otros símbolos ni el componente', () => {
    expect(namesMoreArrow("uiSymbol('keysSide'); const more = 'más'; moreHint('left', { hidden: 2 })")).toBe(false);
  });

  it('ningún archivo de src/ nombra moreAbove, moreBelow, moreLeft ni moreRight fuera del componente y el tema', () => {
    const offenders = sourceFiles(SRC)
      .filter((path) => !ALLOWED.has(relative(SRC, path)))
      .filter((path) => namesMoreArrow(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path));

    // Para avisar que hay más de un lado, `moreHint`; en la ayuda de teclas, `keysMove` y `keysSide`.
    expect(offenders).toEqual([]);
  });
});
