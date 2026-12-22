import type { Clock } from '../../lib/time/clock';
import type { LocalRecorder } from '../vouchers/voucher-record-saving';

import { type IssuedSave, lookUp, type LookUpOptions, saveIssued } from './pending-lookup';
import { createPendingRecorder } from './pending-recorder';
import { isEqualSale, saleKeyOf, type SaleRequest } from './pending-request';
import type { PendingRequest, PendingStore, StoredPending } from './pending-store';

/*
 * Antes de mandar una venta: si en la cola hay una igual que se mandó y no se sabe si salió, se consulta su número. Si
 * ARCA la tiene, se guarda, se cierra su pendiente y no se manda nada: puede ser la misma cargada otra vez. Frena una sola
 * vez por cada venta cortada, porque ya cerrada no vuelve a frenar.
 *
 * Con el número libre no frena: la nueva pide ese mismo número, y de las dos ARCA autoriza una.
 */

/** Una venta que se iba a mandar, y la igual que ya está emitida. */
export interface RepeatedSale extends IssuedSave {
  readonly cae: string;
  /** El lugar de la que se iba a mandar, desde 1. */
  readonly index: number;
  readonly numero: number;
  /** La que ya salió, como se leyó. */
  readonly pending: StoredPending;
  readonly unidentifiedReceiver?: boolean;
}

/** Una que se está por mandar. */
export interface SaleToSend {
  readonly index: number;
  readonly request: SaleRequest;
}

export interface RepeatedSaleGuard {
  /** Antes de mandar la primera: las que ya salieron, a lo sumo una por cada venta. */
  readonly check: (sales: readonly SaleToSend[]) => Promise<readonly RepeatedSale[]>;
  /**
   * Con el número ya pedido y antes de mandarla: si no es el de una que se vio libre, esa pudo llegar a ARCA recién, y se
   * mira de nuevo, una vez. `onlyThis`: ya se mandó alguna del lote, así que se miran solo las de esta.
   */
  readonly recheck: (index: number, request: PendingRequest, onlyThis: boolean) => Promise<readonly RepeatedSale[]>;
}

export interface RepeatedSaleOptions extends LookUpOptions {
  readonly clock: Clock;
  /** El de los comprobantes de la corrida. */
  readonly recorder: LocalRecorder;
  /** Los ids de las que ya se le mostraron a la persona, que contestó que esta es otra: no se miran. */
  readonly seen?: readonly string[];
  readonly shouldStop?: () => boolean;
  readonly store: PendingStore;
}

const isUncertain = ({ estado, solicitud }: StoredPending) =>
  solicitud !== undefined && (estado === 'sin-confirmar' || estado === 'enviando');

const numberOf = (request: PendingRequest) => ('CbteTipo' in request ? request.CbteDesde : request.Cbte_nro);

/** Nunca tira: si la cola o ARCA no contestan, no frena. */
export function createRepeatedSaleGuard(options: RepeatedSaleOptions): RepeatedSaleGuard {
  const { abandoned, recorder, store } = options;
  const pendingRecorder = createPendingRecorder(store, options);
  const givenUp = abandoned ?? new Promise<never>(() => undefined);
  let hasGivenUp = false;
  /** Las que se vieron con su número libre, con el lugar de la venta que se va a mandar. */
  let free: ReadonlyArray<{ readonly index: number; readonly pending: StoredPending }> = [];

  void abandoned?.then(() => (hasGivenUp = true));

  const isStopped = () => hasGivenUp || options.shouldStop?.() === true;

  async function look(index: number, pending: StoredPending): Promise<RepeatedSale | undefined> {
    const sending = pendingRecorder.track(pending);
    const seen = await lookUp(pending, sending, options);

    // Cortada: no se cierra sin haberla mostrado, o la próxima vez no frenaría.
    if (isStopped()) {
      return undefined;
    }

    switch (seen.kind) {
      case 'issued': {
        const { cae, numero, unidentifiedReceiver } = seen;

        return { ...(await saveIssued(seen, sending, recorder)), cae, index, numero, pending, unidentifiedReceiver };
      }
      case 'number-in-flight':
        // La está mandando otro ARCLI: la cierra él.
        return { cae: seen.cae, index, numero: seen.numero, pending };
      case 'seen':
        // Lo que se vio de una que se está mandando lo anota quien la manda.
        if (pending.estado !== 'enviando') {
          await sending.looked(seen.event, givenUp);
        }

        if (seen.seen.kind === 'libre') {
          free = [...free, { index, pending }];
        }

        return undefined;
      case 'unknown':
        return undefined;
    }
  }

  return {
    async check(sales) {
      const alike = await Promise.race([
        store.findAlike(sales.map(({ request }) => saleKeyOf(request))).catch(() => []),
        givenUp.then(() => []),
      ]);
      const left = new Set(alike.filter((pending) => isUncertain(pending) && !options.seen?.includes(pending.id)));
      const found: RepeatedSale[] = [];

      for (const { index, request } of sales) {
        for (const pending of left) {
          if (isStopped()) {
            return found;
          }

          if (isEqualSale(pending.solicitud!, request)) {
            // Cada una vale por una sola venta: dos iguales del lote no se frenan con la misma.
            left.delete(pending);

            const repeated = await look(index, pending);

            if (repeated) {
              found.push(repeated);
              break;
            }
          }
        }
      }

      return found;
    },

    async recheck(index, request, onlyThis) {
      const { puntoVenta, tipo } = saleKeyOf(request);
      const isStale = ({ index: other, pending }: (typeof free)[number]) =>
        pending.tipo === tipo &&
        pending.puntoVenta === puntoVenta &&
        pending.numero !== numberOf(request) &&
        (!onlyThis || other === index);
      const stale = free.filter(isStale);
      const found: RepeatedSale[] = [];

      free = free.filter((other) => !isStale(other));

      for (const other of stale) {
        if (isStopped()) {
          break;
        }

        const repeated = found.some((one) => one.index === other.index)
          ? undefined
          : await look(other.index, other.pending);

        if (repeated) {
          found.push(repeated);
        }
      }

      // Lo que se vuelve a ver libre no se mira otra vez.
      free = free.filter(({ pending }) => !stale.some((other) => other.pending === pending));

      return found;
    },
  };
}
