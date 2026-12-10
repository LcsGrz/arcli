import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type BatchReviewConfig, batchReviewPrompt } from '../batch-review-prompt';

import { VirtualTerminal } from './virtual-terminal';

/*
 * Tests primero de la vista del lote en el asistente: la misma vista de `--cargar` (←/→, espacio, Enter, Esc) con una
 * tecla más para editar el comprobante que se ve. En el comando no se edita, solo se saca.
 *
 * Propuesta (el contrato que usa `cargar-archivo.flow.test.ts`):
 * - `editable: true` suma "e editar" a la línea de teclas; `e` cierra la vista con
 *   `{ edit: <lugar en el archivo>, kept: <los marcados, por su lugar> }`.
 * - Al volver de editar, la vista se abre con `kept` (los mismos marcados) y `current` (parada en el editado, por su
 *   lugar en el archivo).
 */

const SPACE = ' ';
const RIGHT = '\u001B[C';
const LEFT = '\u001B[D';
const ENTER = '\r';

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

/** Lo que el asistente le pasa de más a la vista (Propuesta). */
type EditableConfig = Partial<BatchReviewConfig> & {
  readonly current?: number;
  readonly editable?: boolean;
  readonly kept?: readonly number[];
};

function items(count: number): BatchReviewConfig['items'] {
  return Array.from({ length: count }, (_, position) => {
    const panel = [`FACTURA C · ${position + 1} DE ${count}`, `monto del #${position + 1}`].join('\n');

    return { index: position + 1, panel, skippedPanel: `${panel}\nNO SE EMITIRÁ` };
  });
}

const originalColumns = process.stdout.columns;

afterEach(() => {
  vi.unstubAllEnvs();
  process.stdout.columns = originalColumns;
});

/** La vista de verdad, sin color: las teclas entran por `input` y lo dibujado va a una terminal virtual. */
async function run(keys: readonly string[], config: EditableConfig = {}) {
  vi.stubEnv('NO_COLOR', '1');
  vi.stubEnv('ARCLI_ASCII', '');
  process.stdout.columns = 80;

  const input = new PassThrough();
  const output = Object.assign(new PassThrough(), { columns: 80, rows: 24 });
  const terminal = new VirtualTerminal(80, 24);
  const frames: string[][] = [];

  output.on('data', (chunk: Buffer) => terminal.write(chunk.toString()));

  const answer = batchReviewPrompt({ items: items(3), rows: 24, ...config } as BatchReviewConfig, { input, output });
  const settled = answer.then(
    (value: unknown) => ({ value }),
    (error: unknown) => ({ error }),
  );

  await tick();
  frames.push(terminal.screen().filter(Boolean));

  for (const key of keys) {
    input.write(key);
    await tick();
    frames.push(terminal.screen().filter(Boolean));
  }

  // Si la vista sigue abierta, Enter la cierra: así el test no queda esperando.
  const pending = await Promise.race([settled, tick(50).then(() => undefined)]);

  if (pending === undefined) {
    input.write(ENTER);
  }

  return { frames, pending, result: await settled };
}

const keysLine = (frame: readonly string[] | undefined) => (frame ?? []).join('\n');

describe('vista del lote: editar en el asistente', () => {
  it('en el comando (sin `editable`) no ofrece editar y la e no hace nada', async () => {
    const { frames, pending } = await run(['e']);

    expect(keysLine(frames[0])).not.toMatch(/editar/);
    // La e no la cerró: la cerró el Enter del final.
    expect(pending).toBeUndefined();
  });

  it.fails('con `editable`, la línea de teclas dice "e editar"', async () => {
    // Tests primero (lote en el asistente): pasa a it() al implementarlo.
    const { frames } = await run([], { editable: true });

    expect(keysLine(frames[0])).toMatch(/\be editar\b/);
  });

  it.fails('e cierra la vista con el lugar del que se ve y los que siguen marcados', async () => {
    // Tests primero (lote en el asistente): pasa a it() al implementarlo.
    // Saca el #3 y vuelve al #2 para editarlo.
    const { pending, result } = await run([RIGHT, RIGHT, SPACE, LEFT, 'e'], { editable: true });

    expect(pending, 'la e no cerró la vista').toBeDefined();
    expect(result).toEqual({ value: { edit: 2, kept: [1, 2] } });
  });

  it.fails('al volver de editar abre parada en el editado y con los mismos marcados', async () => {
    // Tests primero (lote en el asistente): pasa a it() al implementarlo.
    const { frames, result } = await run([ENTER], { current: 2, editable: true, kept: [1, 2] });
    const opened = keysLine(frames[0]);

    expect(opened).toMatch(/2 de 3 · 2 se emiten/);
    expect(opened).toContain('FACTURA C · 2 DE 3');
    expect(result).toEqual({ value: [1, 2] });
  });
});
