import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type BatchReviewConfig, batchReviewPrompt } from '../batch-review-prompt';

import { VirtualTerminal } from './virtual-terminal';

const LEFT = '\u001B[D';
const RIGHT = '\u001B[C';
const DOWN = '\u001B[B';
const ESCAPE = '\u001B';
const Q = 'q';
const SPACE = ' ';
const PAGE_DOWN = '\u001B[6~';
const PAGE_UP = '\u001B[5~';
const HOME = '\u001B[H';
const END = '\u001B[F';

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

/** Tres escenas chicas, con su nombre: el paginador lo muestra antes del lugar. */
const SCENES: BatchReviewConfig['items'] = ['colores', 'bordes', 'errores'].map((label, position) => ({
  index: position + 1,
  label,
  panel: [label.toUpperCase(), `fila de ${label}`].join('\n'),
}));

const originalColumns = process.stdout.columns;

afterEach(() => {
  vi.unstubAllEnvs();
  process.stdout.columns = originalColumns;
});

/** La vista de escenas de verdad, con las teclas por `input` y lo dibujado en una terminal virtual. */
async function run(
  keys: readonly string[],
  options: { readonly columns?: number; readonly items?: BatchReviewConfig['items']; readonly rows?: number } = {},
) {
  vi.stubEnv('NO_COLOR', '1');
  vi.stubEnv('ARCLI_ASCII', '');

  const columns = options.columns ?? 80;
  const rows = options.rows ?? 24;

  process.stdout.columns = columns;

  const input = new PassThrough();
  const output = Object.assign(new PassThrough(), { columns, rows });
  const terminal = new VirtualTerminal(columns, rows);
  const frames: string[][] = [];

  output.on('data', (chunk: Buffer) => terminal.write(chunk.toString()));

  const answer = batchReviewPrompt({ items: options.items ?? SCENES, mode: 'scenes', rows }, { input, output });

  await tick();
  frames.push(terminal.screen().filter(Boolean));

  for (const key of keys) {
    input.write(key);
    // Esc solo: readline espera un rato por si es el comienzo de una secuencia.
    await tick(key === ESCAPE ? 600 : 5);
    frames.push(terminal.screen().filter(Boolean));
  }

  return { frames, result: await answer };
}

/** El paginador en una línea: la posición y las marcas. */
const pagerOf = (frame: readonly string[] | undefined) =>
  (frame ?? [])
    .slice(0, 2)
    .map((line) => line.trim())
    .join('  ');

describe('la vista de escenas del storybook', () => {
  it('muestra una escena por vez, con su nombre y su lugar en el paginador y las teclas debajo', async () => {
    const { frames } = await run([Q]);

    expect(frames[0]?.map((line) => line.trim())).toEqual([
      'colores · 1 de 3',
      '◉ ● ●',
      'COLORES',
      'fila de colores',
      '←→ otra escena · q salir',
    ]);
  });

  it('←→ recorren las escenas, no pasan de la primera ni de la última, y q sale sin dejar nada', async () => {
    const { frames, result } = await run([LEFT, RIGHT, RIGHT, RIGHT, LEFT, Q]);

    expect(frames.map(pagerOf)).toEqual([
      'colores · 1 de 3  ◉ ● ●',
      // ← en la primera no hace nada.
      'colores · 1 de 3  ◉ ● ●',
      'bordes · 2 de 3  ● ◉ ●',
      'errores · 3 de 3  ● ● ◉',
      // → en la última tampoco.
      'errores · 3 de 3  ● ● ◉',
      'bordes · 2 de 3  ● ◉ ●',
      '',
    ]);
    expect(frames[3]).toContain('ERRORES');
    expect(result).toBe(false);
  });

  it('Esc también sale', async () => {
    const { frames, result } = await run([RIGHT, ESCAPE]);

    expect(frames.at(-1)).toEqual([]);
    expect(result).toBe(false);
  });

  it('una escena más alta que la terminal se recorre con ↑↓, como un comprobante del lote', async () => {
    const tall = [
      { index: 1, label: 'consultas', panel: Array.from({ length: 40 }, (_, row) => `fila ${row + 1}`).join('\n') },
    ];
    const { frames } = await run([DOWN, DOWN, Q], { items: tall, rows: 12 });

    expect(frames[0]).toContain('fila 1');
    expect(frames[0]).not.toContain('fila 40');
    // A 80 columnas la línea de teclas se parte en dos, entre una tecla y otra.
    expect(frames[0]?.slice(-2).join(' ')).toContain('↑↓ ver más');
    expect(frames[2]).not.toContain('fila 2');
    expect(frames[2]).toContain('fila 3');
    // Nunca pasa del alto: si no, cada tecla dejaría una copia arriba.
    expect(frames.every((frame) => frame.length <= 11)).toBe(true);
  });

  it('PgDn, espacio y PgUp mueven de a una pantalla; Inicio y Fin van a las puntas, y la línea de teclas los nombra', async () => {
    const tall = [
      { index: 1, label: 'consultas', panel: Array.from({ length: 400 }, (_, row) => `fila ${row + 1}`).join('\n') },
    ];
    const { frames } = await run([PAGE_DOWN, SPACE, PAGE_UP, END, HOME, Q], { columns: 120, items: tall, rows: 20 });
    /** La primera fila que se ve y cuántas entran. */
    const view = (frame: readonly string[] | undefined) => {
      const rows = (frame ?? []).filter((line) => /^fila \d+$/.test(line));

      return { first: Number(rows[0]?.slice(5)), size: rows.length };
    };
    const { size } = view(frames[0]);

    expect(size).toBeGreaterThan(3);
    expect(frames.slice(0, 6).map((frame) => view(frame).first)).toEqual([
      1,
      1 + size,
      // Espacio no saca nada en las escenas: baja una pantalla, como PgDn.
      1 + 2 * size,
      1 + size,
      // Fin: la última fila queda abajo de todo.
      401 - size,
      1,
    ]);
    expect(frames[4]).toContain('fila 400');
    expect(frames[0]?.at(-1)).toBe(
      '←→ otra escena · ↑↓ ver más · pgup/pgdn/espacio una pantalla · inicio/fin principio o final · q salir',
    );
  });

  it('si la escena entra entera, la línea de teclas no nombra las de bajar', async () => {
    const { frames } = await run([PAGE_DOWN, END, Q]);

    expect(frames[0]?.at(-1)).toBe('←→ otra escena · q salir');
    expect(frames[2]).toEqual(frames[0]);
  });

  it('una línea más ancha que la terminal se corta con …, para no pasar del alto al partirse', async () => {
    const wide = [{ index: 1, label: 'certificados', panel: `${'x'.repeat(100)}\nfin` }];
    const { frames } = await run([Q], { columns: 60, items: wide });

    expect(frames[0]).toContain(`${'x'.repeat(59)}…`);
    expect(frames[0]).toContain('fin');
  });
});
