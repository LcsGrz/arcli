import { retryPendings } from './pending-retry';
import type { RetryOptions, RetryResult } from './pending-retry.types';
import { failedBefore, notEmitted, settled } from './pending-retry-results';
import type { StoredPending } from './pending-store';
import { decideEvent } from './pending-transitions';

/**
 * Reintenta uno `dudoso` que la persona dijo que es otra venta: suelta su número, que en ARCA es de otro comprobante, y
 * va con uno nuevo. Eso se anota recién al confirmar: sin emitirlo sigue dudoso, y ningún reintento sin su id lo manda.
 */
export async function retryOtherSale(doubtful: StoredPending, options: RetryOptions): Promise<RetryResult> {
  // Como va a quedar, sin anotarlo todavía.
  const released = decideEvent(doubtful, doubtful, { hecho: 'es-otra-venta' }, [], options.clock.now());

  if (released.kind !== 'done') {
    throw new Error('Solo uno dudoso puede ser otra venta.');
  }

  let isReleased = false;
  let notReleased: RetryResult | undefined;

  const [result] = await retryPendings(
    [released.pending],
    {
      ...options,
      async confirm(toSend) {
        if (!(await options.confirm(toSend))) {
          return false;
        }

        try {
          const outcome = await options.store.record(doubtful, { hecho: 'es-otra-venta' });

          isReleased = outcome.kind === 'done';

          if (!isReleased) {
            // Otro ARCLI lo cambió desde que se leyó: vale lo que haya quedado, y no se manda.
            const now = outcome.kind === 'not-found' ? doubtful : outcome.pending;

            notReleased = settled(now) ?? notEmitted('otro-arcli-lo-emite', now);
          }
        } catch (error) {
          notReleased = failedBefore(error, doubtful);
        }

        return isReleased;
      },
    },
    { isOtherSale: true },
  );

  // `retryPendings` da un resultado por pendiente.
  return notReleased ?? (isReleased ? result! : { ...result!, pending: doubtful });
}
