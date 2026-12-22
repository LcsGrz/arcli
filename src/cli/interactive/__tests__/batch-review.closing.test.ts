import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { writeTerminalOutput } from '../../../ui';
import { reviewBatchResult } from '../batch-review';
import type * as BatchReviewPromptModule from '../batch-review-prompt';

import { VirtualTerminal } from './virtual-terminal';

/*
 * El resumen del lote se escribe antes de abrir la vista del resultado. Con un recuadro más alto que la terminal, al
 * recorrerlo queda arriba de todo lo que se vio: al cerrar se vuelve a escribir. La vista y `prompts` son los de verdad;
 * solo las teclas y lo dibujado van a una terminal virtual.
 */

const io = vi.hoisted(() => ({ input: undefined as unknown, output: undefined as unknown }));

vi.mock('../batch-review-prompt', async (importOriginal) => {
  const actual = await importOriginal<typeof BatchReviewPromptModule>();

  return {
    ...actual,
    batchReviewPrompt: (config: BatchReviewPromptModule.BatchReviewConfig, context?: object) =>
      actual.batchReviewPrompt(config, { ...context, ...(io as object) }),
  };
});

const ROWS = 24;
const SUMMARY = 'RESUMEN DEL LOTE';
const originalRows = process.stdout.rows;

afterEach(() => {
  process.stdout.rows = originalRows;
  vi.restoreAllMocks();
});

async function closeResult(lines: number, key: string) {
  const input = new PassThrough();
  const output = Object.assign(new PassThrough(), { columns: 80, rows: ROWS });
  const terminal = new VirtualTerminal(80, ROWS);
  const draw = (chunk: Buffer | string) => terminal.write(chunk.toString().replaceAll('\r\n', '\n'));

  Object.assign(io, { input, output });
  process.stdout.rows = ROWS;
  output.on('data', draw);
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    draw(chunk as string);

    return true;
  });

  writeTerminalOutput(SUMMARY);

  const items = [1, 2].map((index) => ({
    index,
    panel: Array.from({ length: lines }, (_, row) => `#${index} fila ${row + 1}`).join('\n'),
    problem: false,
  }));
  const closed = reviewBatchResult({ items, summary: SUMMARY });
  const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  await tick(20);

  for (const pressed of ['\u001B[C', key]) {
    input.write(pressed);
    await tick(pressed === '\u001B' ? 600 : 20);
  }

  await closed;

  const count = (rows: readonly string[]) => rows.filter((line) => line.includes(SUMMARY)).length;

  return { inHistory: count(terminal.history()), onScreen: count(terminal.screen()) };
}

describe('cerrar el resultado del lote', () => {
  it.each([
    ['Enter', '\r'],
    ['Esc', '\u001B'],
    ['Ctrl+C', '\u0003'],
  ])('con un recuadro alto, %s deja el resumen en pantalla', async (_name, key) => {
    expect(await closeResult(ROWS * 2, key)).toEqual({ inHistory: 2, onScreen: 1 });
  });

  it('si ninguno fue alto, no se repite', async () => {
    expect(await closeResult(3, '\r')).toEqual({ inHistory: 1, onScreen: 1 });
  });
});
