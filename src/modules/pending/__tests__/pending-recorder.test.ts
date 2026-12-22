import { describe, expect, it, vi } from 'vitest';

import { memoryPendingStore } from '../../../testing/pending-stores';
import { LocalDataError } from '../../local-data/local-data-error';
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

  describe('confirmado al consultar su número', () => {
    const confirmed = { cae: '75123456789012', hallazgo: { cae: '75123456789012' }, numero: 41 };
    const never = new Promise(() => undefined);

    it('ya estaba emitido con otro CAE: es nuestro igual, y lo informa para avisar', async () => {
      const other = newPending(emissionPending(), 'otro', clock.now());
      const store = storeAnswering(async () => ({ kind: 'issued-with-other-cae', pending: other }));
      const sending = createPendingRecorder(store, { clock }).track();

      await sending.save(emissionPending);

      expect(await sending.confirmed(confirmed, never)).toBeUndefined();
      expect(await sending.answered(issued)).toEqual({ closing: 'other-cae' });
      expect(store.record).toHaveBeenCalledTimes(1);
    });

    it('si se deja de esperar la base antes de cerrarlo, es nuestro igual y después se cierra sin avisar nada', async () => {
      const onSaving = vi.fn();
      const store = { ...memoryPendingStore(clock), check: () => new Promise<never>(() => undefined) };
      const sending = createPendingRecorder(store, { clock, onSaving }).track();

      await sending.save(emissionPending);

      expect(await sending.confirmed(confirmed, Promise.resolve())).toBeUndefined();
      expect(await sending.answered(issued)).toBeUndefined();
      expect(onSaving.mock.calls).toEqual([[true], [false], [true], [false]]);
    });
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

  // En Windows `process.kill` no manda la señal: termina el proceso.
  it.skipIf(process.platform === 'win32')(
    'una señal que llegó con el proceso bloqueado: si no se pudo guardar se atiende antes de mandar; si se guardó, no',
    async () => {
      const onSignal = vi.fn();
      const saveWith = async (fails: boolean) => {
        const store = memoryPendingStore(clock);
        const recorder = createPendingRecorder(
          {
            ...store,
            create: async (pending) => {
              process.kill(process.pid, 'SIGUSR2');

              if (fails) {
                throw new LocalDataError('locked', 'base falsa: locked');
              }

              return store.create(pending);
            },
          },
          { clock },
        );

        await recorder.track().save(emissionPending);
      };

      process.on('SIGUSR2', onSignal);

      try {
        await saveWith(true);
        expect(onSignal).toHaveBeenCalledTimes(1);

        await saveWith(false);
        expect(onSignal).toHaveBeenCalledTimes(1);
        await vi.waitFor(() => expect(onSignal).toHaveBeenCalledTimes(2));
      } finally {
        process.off('SIGUSR2', onSignal);
      }
    },
  );
});
