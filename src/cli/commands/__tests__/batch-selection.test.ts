import { beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import type { ReviewBatchResultOptions } from '../../interactive/batch-review';

import {
  batch,
  DO_NOT_EMIT,
  emissionCalls,
  EMIT,
  EMIT_WITH_PDF,
  FC,
  type Run,
  runBilling,
  type RunOptions,
  useEmissionSequence,
} from './emission-sequence.fixture';

/**
 * Lote navegable: con `--cargar` y un array de más de uno, en una terminal y sin `--json`, la vista previa muestra un
 * comprobante por vez y deja sacar los que no se emiten. Acá, por el comando real y con ARCA falso, lo que pasa después
 * de elegir: qué se pregunta, qué recibe ARCA y qué se ve. La vista navegable se reemplaza por `reviewBatch`, que
 * devuelve el lugar en el archivo (desde 1) de los que quedaron.
 */
const reviewBatch = vi.hoisted(() => vi.fn<(...args: readonly unknown[]) => Promise<readonly number[] | false>>());
/** La vista del resultado del lote: se cierra enseguida; sus recuadros se leen de lo que recibió. */
const reviewBatchResult = vi.hoisted(() => vi.fn<(options: ReviewBatchResultOptions) => Promise<void>>());

vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../../interactive/batch-review', () => ({ reviewBatch, reviewBatchResult }));

useEmissionSequence();

beforeEach(() => {
  reviewBatch.mockReset();
  reviewBatchResult.mockReset();
  reviewBatchResult.mockResolvedValue(undefined);
});

const TTY: RunOptions = { tty: true };

function plain(text: string): string {
  return stripAnsi(text).replace(/[│┃║╏╎┊▎\s]+/g, ' ');
}

/** Los recuadros de la vista del resultado, seguidos. */
const resultPanels = () =>
  plain((reviewBatchResult.mock.lastCall?.[0].items ?? []).map(({ panel }) => panel).join('\n'));

const questions = ({ events }: Run) => events.filter((text) => text.startsWith('pregunta: '));
const amounts = ({ sent }: Run) => sent.map((payload) => payload.ImpTotal);

describe('se emiten solo los que quedaron en el lote', () => {
  it('con 2 de 3, pregunta por los 2 y ARCA recibe solo esos, en orden', async () => {
    reviewBatch.mockResolvedValue([1, 3]);

    const run = await runBilling(['--cargar', batch(3)], { ...TTY, answers: [EMIT] });

    expect(reviewBatch).toHaveBeenCalledTimes(1);
    expect(questions(run)).toEqual([expect.stringContaining('¿Emitimos los 2 comprobantes en testing?')]);
    expect(amounts(run)).toEqual([1000, 3000]);
    expect(run.events.at(-1)).toBe('fin: exit 0');
  });

  it('el resultado y el PDF de cada uno llevan su lugar en el archivo, no en lo que se emitió', async () => {
    reviewBatch.mockResolvedValue([1, 3]);

    const run = await runBilling(['--cargar', batch(3)], {
      ...TTY,
      answers: [EMIT_WITH_PDF],
      config: { pdf: 'siempre' },
    });
    const output = resultPanels();

    expect(amounts(run)).toEqual([1000, 3000]);
    expect(run.events).toEqual(expect.arrayContaining(['PDF generar 42', 'PDF generar 43']));
    // Cada uno, en el título de su recuadro, con su PDF debajo.
    expect(reviewBatchResult.mock.lastCall?.[0].items.map(({ index }) => index)).toEqual([1, 3]);
    expect(output).toMatch(/FACTURA C · 1 DE 3 .*CAE.*PDF guardado.*FACTURA C · 3 DE 3 .*CAE.*PDF guardado/);
    expect(`${output} ${plain(run.stdout)}`).not.toMatch(/· \d de 2\b|· 2 de 3/i);
  });

  it('un lote cortado no da por pendiente el que se sacó', async () => {
    reviewBatch.mockResolvedValue([1, 3]);

    // El #1 sale; el #3, el siguiente que se emite, falla antes de mandarlo.
    const run = await runBilling(['--cargar', batch(3)], { ...TTY, answers: [EMIT], arca: ['A', 'sin numero'] });
    const error = plain(run.stderr);

    expect(amounts(run)).toEqual([1000]);
    expect(error).toContain('El lote se interrumpió en el comprobante #3: LoginFault');
    expect(error).toContain('Procesados: 1 de 2.');
    expect(error).toContain('Sin procesar: #3.');
    expect(run.events.at(-1)).toBe('fin: exit 1');
  });
});

describe('después de la vista del lote', () => {
  it('el resultado trae los avisos de cada uno: la vista se borra al cerrarse', async () => {
    reviewBatch.mockResolvedValue([1, 2, 3]);

    // El #3 con una fecha futura: su aviso solo se vería en la vista, si el resultado no lo repitiera.
    const path = batch(3, (position) => (position === 2 ? { fechaComprobante: '20/11/2026' } : {}));
    const run = await runBilling(['--cargar', path], { ...TTY, answers: [EMIT] });
    const output = resultPanels();

    expect(amounts(run)).toEqual([1000, 2000, 3000]);
    expect(output).toContain('La fecha del comprobante (20/11/2026) es futura');
    expect(output).toMatch(/FACTURA C · 3 DE 3 .*CAE/);
  });

  it('con "No" en "¿Emitimos?" no se emite ninguno y dice que no se emitió nada', async () => {
    reviewBatch.mockResolvedValue([1, 3]);

    const run = await runBilling(['--cargar', batch(3)], { ...TTY, answers: [DO_NOT_EMIT] });

    expect(questions(run)).toEqual([expect.stringContaining('¿Emitimos los 2 comprobantes en testing?')]);
    expect(run.sent).toEqual([]);
    expect(emissionCalls(run)).toEqual([]);
    expect(run.events).toContain('salida: no se emitió nada');
    expect(run.events.at(-1)).toBe('fin: exit 0');
  });
});

describe('un lote cortado sin sacados', () => {
  it('cada procesado lleva su lugar sobre el total del archivo, no sobre los procesados', async () => {
    // El #1 sale; el #2 falla antes de mandarlo.
    const run = await runBilling(['--cargar', batch(3), '--emitir'], {
      arca: ['A', 'sin numero'],
      config: { pdf: 'siempre' },
    });
    const output = plain(run.stdout);

    expect(amounts(run)).toEqual([1000]);
    // Su PDF, debajo de su recuadro.
    expect(output).toMatch(/FACTURA C · 1 DE 3 .*CAE.*PDF guardado/);
    expect(output).not.toMatch(/· 1 de 1\b/i);
    expect(run.events.at(-1)).toBe('fin: exit 1');
  });
});

describe('un array de uno', () => {
  it('su PDF sale sin rótulo, como siempre', async () => {
    const run = await runBilling(['--cargar', batch(1), '--emitir'], { config: { pdf: 'siempre' } });
    const output = plain(run.stdout);

    expect(output).toContain('FACTURA C · 1 DE 1');
    expect(output).toContain('PDF guardado');
    expect(output).not.toContain('1 de 1: PDF guardado');
  });
});

describe('Ctrl+C en la vista del lote', () => {
  it('corta como "¿Emitimos?": dice que no se emitió nada, sale con 1 y no llama a ARCA para emitir', async () => {
    reviewBatch.mockRejectedValue(
      Object.assign(new Error('User force closed the prompt with SIGINT'), { name: 'ExitPromptError' }),
    );

    // Si la vista no estuviera, la pregunta de siempre emitiría los 3.
    const run = await runBilling(['--cargar', batch(3)], { ...TTY, answers: [EMIT] });

    expect(reviewBatch).toHaveBeenCalledTimes(1);
    expect(emissionCalls(run).filter((text) => text.startsWith('ARCA createVoucher'))).toEqual([]);
    expect(questions(run)).toEqual([]);
    expect(plain(run.stderr)).toContain('Cancelado. No se emitió nada.');
    expect(run.events.at(-1)).toBe('fin: exit 1');
  });
});

describe('fuera de la terminal o con la decisión tomada, el lote sale como siempre', () => {
  const PREVIEWS = 'salida: vista previa, vista previa, vista previa';

  it('sin terminal: las 3 vistas previas, sin preguntar ni emitir', async () => {
    const run = await runBilling(['--cargar', batch(3)]);

    expect(reviewBatch).not.toHaveBeenCalled();
    expect(questions(run)).toEqual([]);
    expect(run.sent).toEqual([]);
    expect(run.events).toContain(PREVIEWS);
    expect(plain(run.stdout)).toMatch(/· 1 DE 3 .*· 2 DE 3 .*· 3 DE 3 /);
  });

  it('con --json, aunque haya una terminal: el array de las 3, sin preguntar ni emitir', async () => {
    const run = await runBilling(['--cargar', batch(3)], { ...TTY, json: true });

    expect(reviewBatch).not.toHaveBeenCalled();
    expect(questions(run)).toEqual([]);
    expect(run.sent).toEqual([]);
    expect(JSON.parse(stripAnsi(run.stdout))).toHaveLength(3);
  });

  it('con --emitir, aunque haya una terminal: emite las 3 sin preguntar', async () => {
    const run = await runBilling(['--cargar', batch(3), '--emitir'], TTY);

    expect(reviewBatch).not.toHaveBeenCalled();
    expect(questions(run)).toEqual([]);
    expect(amounts(run)).toEqual([1000, 2000, 3000]);
    // Sin la vista previa del lote, tampoco la del resultado: todo seguido.
    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(plain(run.stdout)).toMatch(/· 1 DE 3 .*· 2 DE 3 .*· 3 DE 3 /);
  });

  it('con --previsualizar, aunque haya una terminal: las 3 vistas previas, sin preguntar ni emitir', async () => {
    const run = await runBilling(['--cargar', batch(3), '--previsualizar'], TTY);

    expect(reviewBatch).not.toHaveBeenCalled();
    expect(questions(run)).toEqual([]);
    expect(run.sent).toEqual([]);
    expect(run.events).toContain(PREVIEWS);
  });

  it('un array de uno, en la terminal: su vista previa y "¿Emitimos?" como siempre', async () => {
    const run = await runBilling(['--cargar', batch(1)], { ...TTY, answers: [EMIT] });

    expect(reviewBatch).not.toHaveBeenCalled();
    expect(questions(run)).toEqual([expect.stringContaining('¿Emitimos')]);
    expect(amounts(run)).toEqual([1000]);
    expect(plain(run.stdout)).toContain('FACTURA C · 1 DE 1');
  });

  it('un comprobante suelto, en la terminal: su vista previa y "¿Emitimos?" como siempre', async () => {
    const run = await runBilling(FC, { ...TTY, answers: [EMIT] });

    expect(reviewBatch).not.toHaveBeenCalled();
    expect(questions(run)).toEqual([expect.stringContaining('¿Emitimos')]);
    expect(amounts(run)).toEqual([1000]);
  });
});
