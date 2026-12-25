import { expected } from '../../lib/objects/expected';

import { retryPendings } from './pending-retry';
import type { RetryOptions, RetryResult } from './pending-retry.types';
import { failedBefore, notEmitted, settled } from './pending-retry-results';
import type { PendingOutcome, StoredPending } from './pending-store';
import { decideEvent } from './pending-transitions';

/**
 * Reintenta uno `dudoso` que la persona dijo que es otra venta: suelta su número, que en ARCA es de otro comprobante, y
 * va con uno nuevo. Eso se anota recién al confirmar: sin emitirlo sigue dudoso, y ningún reintento sin su id lo manda.
 *
 * La respuesta vale para la emitida que se le mostró. Si puede ser también otra, no se manda: se anota la respuesta y
 * decide por esa, o la espera.
 */
export async function retryOtherSale(doubtful: StoredPending, options: RetryOptions): Promise<RetryResult> {
  const { store } = options;
  // Como va a quedar, sin anotarlo todavía.
  const preview = decideEvent(doubtful, doubtful, { hecho: 'es-otra-venta' }, [], options.clock.now());

  if (preview.kind !== 'done') {
    throw new Error('Solo uno dudoso puede ser otra venta.');
  }

  let released: PendingOutcome | undefined;
  let notReleased: RetryResult | undefined;

  const release = async () => (released ??= await store.record(doubtful, { hecho: 'es-otra-venta' }));

  /** Lo anota; si otro ARCLI lo cambió desde que se leyó o la cola falla, vale lo que haya quedado y no se manda. */
  async function isReleased(): Promise<boolean> {
    try {
      const outcome = await release();

      if (outcome.kind !== 'done') {
        const now = outcome.kind === 'not-found' ? doubtful : outcome.pending;

        notReleased = settled(now) ?? notEmitted('otro-arcli-lo-emite', now);
      }
    } catch (error) {
      notReleased = failedBefore(error, doubtful);
    }

    return notReleased === undefined;
  }

  // `retryPendings` da un resultado por pendiente.
  const [result] = await retryPendings([preview.pending], {
    ...options,
    confirm: async (toSend) => (await options.confirm(toSend)) && isReleased(),
    store: {
      ...store,
      async record(ref, event) {
        const outcome = event.hecho === 'repetida' ? await release() : undefined;

        return outcome && outcome.kind !== 'done' ? outcome : store.record(ref, event);
      },
    },
  });

  // Espera a otra: sin anotarla, dos que se esperan entre sí no se destraban.
  if (result?.kind === 'sin-emitir' && result.waitsFor) {
    await isReleased();
  }

  if (notReleased) {
    return notReleased;
  }

  const retried = expected(result, 'el resultado del pendiente');

  return released ? retried : { ...retried, pending: doubtful };
}
