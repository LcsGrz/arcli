import { describe, expect, it, vi } from 'vitest';

import { memoryPendingStore } from '../../../testing/pending-stores';
import { createPendingRecorder } from '../pending-recorder';
import type { PendingOutcome, PendingStore } from '../pending-store';
import { newPending } from '../pending-transitions';

import { emissionPending } from './pending-store.fixtures';

/** Los bordes del cierre que no se ven emitiendo (pending-emission.test.ts tiene el resto). */

const clock = { now: () => new Date('2026-11-26T15:00:00.000Z') };
const issued = () => ({ cae: '75123456789012', numero: 41 });

const storeAnswering = (outcome: () => Promise<PendingOutcome>): PendingStore => ({
  ...memoryPendingStore(clock),
  record: vi.fn(outcome),
});

describe('createPendingRecorder', () => {
  it('ya estaba emitido con otro CAE: lo informa para avisar', async () => {
    const other = newPending(emissionPending(), 'otro', clock.now());
    const store = storeAnswering(async () => ({ kind: 'issued-with-other-cae', pending: other }));
    const sending = createPendingRecorder(store, { clock }).track();

    await sending.save(emissionPending);

    expect(await sending.answered(issued)).toEqual({ closing: 'other-cae' });
  });

  it('si se deja de esperar mientras se cierra uno con CAE, vuelve como interrumpido', async () => {
    const onSaving = vi.fn();
    const sending = createPendingRecorder(
      storeAnswering(() => new Promise(() => undefined)),
      { abandoned: Promise.resolve(), clock, onSaving },
    ).track();

    await sending.save(emissionPending);

    expect(await sending.answered(issued)).toEqual({ closing: 'interrupted' });
    expect(onSaving.mock.calls).toEqual([[true], [false]]);
  });

  it('leer la respuesta de ARCA nunca lanza: el que la lee mal queda sin cerrar', async () => {
    const store = memoryPendingStore(clock);
    const sending = createPendingRecorder(store, { clock }).track();

    await sending.save(emissionPending);

    expect(
      await sending.answered(() => {
        throw new Error('ilegible');
      }),
    ).toEqual({ closing: 'unexpected' });
  });
});
