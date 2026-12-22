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

  it('una escena más alta que la terminal sale entera, y la línea de teclas no nombra las de bajar', async () => {
    const tall = [
      { index: 1, label: 'consultas', panel: Array.from({ length: 40 }, (_, row) => `fila ${row + 1}`).join('\n') },
    ];
    const { frames } = await run([DOWN, PAGE_DOWN, SPACE, END, Q], { items: tall, rows: 12 });

    expect(frames[0]?.map((line) => line.trim()).slice(-4)).toEqual([
      'fila 40',
      'consultas · 1 de 1',
      '◉',
      '←→ otra escena · q salir',
    ]);
    // Se recorre con la rueda de la terminal: esas teclas ya no hacen nada.
    expect(frames.slice(1, 5)).toEqual([frames[0], frames[0], frames[0], frames[0]]);
    expect(frames.at(-1)).toEqual([]);
  });

  it('una línea más ancha que la terminal se corta con …, para que partida no desarme el recuadro', async () => {
    const wide = [{ index: 1, label: 'certificados', panel: `${'x'.repeat(100)}\nfin` }];
    const { frames } = await run([Q], { columns: 60, items: wide });

    expect(frames[0]).toContain(`${'x'.repeat(59)}…`);
    expect(frames[0]).toContain('fin');
  });
});
