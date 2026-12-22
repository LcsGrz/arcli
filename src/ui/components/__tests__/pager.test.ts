import { afterEach, describe, expect, it, vi } from 'vitest';

import { colorize, stripAnsi, visibleWidth } from '../../primitives/text';
import { pager, type PagerOptions } from '../pager';

afterEach(() => {
  vi.unstubAllEnvs();
});

/** `count` marcas: `o` el actual y `.` los demás, como cualquier lista que se ve de a uno. */
function options(count: number, current: number, overrides: Partial<PagerOptions> = {}): PagerOptions {
  return {
    current,
    marks: Array.from({ length: count }, (_, index) => (index === current ? 'o' : '.')),
    width: 40,
    ...overrides,
  };
}

describe('pager', () => {
  it('las marcas, centradas en el ancho', () => {
    expect(pager(options(3, 1))).toEqual([`${' '.repeat(17)}. o .`]);
  });

  it('con un texto, va arriba de las marcas, también centrado', () => {
    expect(pager(options(3, 1, { caption: '2 se emiten' }))).toEqual([
      `${' '.repeat(14)}2 se emiten`,
      `${' '.repeat(17)}. o .`,
    ]);
  });

  it('a la izquierda, sin relleno', () => {
    expect(pager(options(3, 0, { align: 'left' }))).toEqual(['o . .']);
  });

  it('centra por el ancho visible, sin contar los códigos de color', () => {
    vi.stubEnv('NO_COLOR', '');
    vi.stubEnv('FORCE_COLOR', '1');

    const marks = [colorize('o', 'info'), colorize('x', 'danger'), '.'];
    const [strip = ''] = pager(options(3, 0, { marks }));

    expect(strip).not.toBe(stripAnsi(strip));
    expect(stripAnsi(strip)).toBe(`${' '.repeat(17)}o x .`);
  });

  it('con muchas marcas, las de alrededor del actual y a cada costado cuántas quedan afuera, con su flecha', () => {
    const [strip = ''] = pager(options(50, 25));

    expect(strip.trim()).toBe(`← 18 ${'. '.repeat(7)}o${' .'.repeat(7)} 17 →`);
    expect(visibleWidth(strip)).toBeLessThanOrEqual(40);
  });

  it('en el primero, solo lo de la derecha', () => {
    const [strip = ''] = pager(options(50, 0));

    expect(strip.trim()).toBe(`o${' .'.repeat(14)} 35 →`);
  });

  it('con ARCLI_ASCII, `<` y `>` con la cantidad, y tampoco pasa del ancho', () => {
    vi.stubEnv('ARCLI_ASCII', '1');

    const [strip = ''] = pager(options(50, 0, { marks: Array.from({ length: 50 }, (_, i) => (i ? '*' : '[*]')) }));

    expect(strip.trim()).toBe(`[*]${' *'.repeat(13)} 36 >`);
    expect(visibleWidth(strip)).toBeLessThanOrEqual(40);
  });
});
