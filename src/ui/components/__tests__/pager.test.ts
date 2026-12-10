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
    position: [`${current + 1} de ${count}`],
    width: 40,
    ...overrides,
  };
}

describe('pager', () => {
  it('arriba la posición y debajo las marcas, centradas en el ancho', () => {
    expect(pager(options(3, 1))).toEqual([`${' '.repeat(17)}2 de 3`, `${' '.repeat(17)}. o .`]);
  });

  it('a la izquierda, sin relleno', () => {
    expect(pager(options(3, 0, { align: 'left' }))).toEqual(['1 de 3', 'o . .']);
  });

  it('centra por el ancho visible, sin contar los códigos de color', () => {
    vi.stubEnv('NO_COLOR', '');
    vi.stubEnv('FORCE_COLOR', '1');

    const marks = [colorize('o', 'info'), colorize('x', 'danger'), '.'];
    const [, strip = ''] = pager(options(3, 0, { marks }));

    expect(strip).not.toBe(stripAnsi(strip));
    expect(stripAnsi(strip)).toBe(`${' '.repeat(17)}o x .`);
  });

  it('las partes de la posición van juntas con `·` y bajan enteras si no entran', () => {
    const lines = pager(options(12, 11, { position: ['12 de 12', 'tuvo problemas', '10 con problemas'], width: 30 }));

    expect(lines.map((line) => line.trim())).toEqual([
      '12 de 12 · tuvo problemas',
      '10 con problemas',
      '. . . . . . . . . . . o',
    ]);
    expect(lines.every((line) => visibleWidth(line) <= 30)).toBe(true);
  });

  it('con muchas marcas, las de alrededor del actual y a cada costado cuántas quedan afuera, con su flecha', () => {
    const [, strip = ''] = pager(options(50, 25));

    expect(strip.trim()).toBe(`← 18 ${'. '.repeat(7)}o${' .'.repeat(7)} 17 →`);
    expect(visibleWidth(strip)).toBeLessThanOrEqual(40);
  });

  it('en el primero, solo lo de la derecha', () => {
    const [, strip = ''] = pager(options(50, 0));

    expect(strip.trim()).toBe(`o${' .'.repeat(14)} 35 →`);
  });

  it('con ARCLI_ASCII, `<` y `>` con la cantidad, y tampoco pasa del ancho', () => {
    vi.stubEnv('ARCLI_ASCII', '1');

    const [, strip = ''] = pager(options(50, 0, { marks: Array.from({ length: 50 }, (_, i) => (i ? '*' : '[*]')) }));

    expect(strip.trim()).toBe(`[*]${' *'.repeat(13)} 36 >`);
    expect(visibleWidth(strip)).toBeLessThanOrEqual(40);
  });
});
