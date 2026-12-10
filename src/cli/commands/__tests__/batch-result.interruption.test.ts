import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { REPEATED_SIGNAL_MS } from '../../interruption';

import {
  batch,
  EMIT_WITH_PDF,
  type Run,
  runBilling,
  type RunOptions,
  useEmissionSequence,
} from './emission-sequence.fixture';

/**
 * La vista del resultado de un lote y las señales: con una señal ya recibida (el lote se cortó al emitir, o mientras se
 * generaba un PDF) no se abre, porque quedaría esperando una tecla de alguien que quiso cortar; todo sale seguido y el
 * comando termina. Acá la vista no se cierra nunca: si se abriera, el test no terminaría.
 */
const reviewBatch = vi.hoisted(() => vi.fn<(...args: readonly unknown[]) => Promise<readonly number[] | false>>());
const reviewBatchResult = vi.hoisted(() => vi.fn<(...args: readonly unknown[]) => Promise<void>>());

vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../../interactive/batch-review', () => ({ reviewBatch, reviewBatchResult }));

useEmissionSequence();

const listeners = () => ({ SIGINT: process.listenerCount('SIGINT'), SIGTERM: process.listenerCount('SIGTERM') });
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

let signals = listeners();

beforeEach(() => {
  signals = listeners();
  vi.spyOn(process, 'kill').mockImplementation(() => true);
  reviewBatch.mockReset();
  reviewBatch.mockResolvedValue([1, 2, 3]);
  reviewBatchResult.mockReset();
  reviewBatchResult.mockImplementation(() => new Promise<void>(() => undefined));
});

afterEach(async () => {
  await vi.waitFor(() => expect(listeners()).toEqual(signals), { timeout: 2000 });
  vi.restoreAllMocks();
});

const TTY: RunOptions = { answers: [EMIT_WITH_PDF], tty: true };

/** Los tres recuadros, seguidos en stdout y en orden. */
function expectInSequence(run: Run, total: number): void {
  expect(reviewBatchResult).not.toHaveBeenCalled();
  expect(plain(run.stdout)).toMatch(
    new RegExp(
      `RESULTADO DEL LOTE .*${Array.from({ length: total }, (_, position) => `${position + 1} DE 3`).join('.*')}`,
    ),
  );
}

describe('con la vista previa del lote y una señal, la vista del resultado no se abre', () => {
  it('lote cortado al emitir el 2.º: los procesados seguidos, el error del lote y exit 1', async () => {
    let calls = 0;

    const run = await runBilling(['--cargar', batch(3)], {
      ...TTY,
      onArcaCall: async (method) => {
        calls += method === 'createVoucher' ? 1 : 0;

        if (method === 'createVoucher' && calls === 2) {
          process.emit('SIGINT', 'SIGINT');
          await pause(REPEATED_SIGNAL_MS + 20);
        }
      },
    });

    expectInSequence(run, 2);
    expect(run.events.at(-1)).toBe('fin: exit 1');
  });

  it('señal mientras se genera un PDF: los tres seguidos, cada uno con lo suyo, y exit 0', async () => {
    const run = await runBilling(['--cargar', batch(3)], {
      ...TTY,
      onPdfStep: (step) => {
        if (step === 'generar 43') {
          process.emit('SIGTERM', 'SIGTERM');
        }
      },
    });

    expectInSequence(run, 3);
    expect(plain(run.stdout)).toContain('Se cortó antes de generar el PDF');
    expect(run.events.at(-1)).toBe('fin: exit 0');
  });
});
