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
 * Con el número libre no frena: la nueva pide ese mismo número, y de las dos ARCA autoriza una. Por lo mismo no se mira la E
 * que se repite con el número y el `Id` de la cortada, como pide su sugerencia.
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
   * Con el número ya pedido y antes de mandarla: si no es el de una que se vio libre, o que ARCA no contestó, esa pudo
   * llegar a ARCA recién, y se mira de nuevo, una vez. `onlyThis`: ya se mandó alguna del lote, así que se miran solo las de esta.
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

/** Una que no se puede comparar no frena. */
function isEqualTo({ solicitud }: StoredPending, request: SaleRequest): boolean {
  try {
    return solicitud !== undefined && isEqualSale(solicitud, request);
  } catch {
    return false;
  }
}

const numberOf = (request: PendingRequest) => ('CbteTipo' in request ? request.CbteDesde : request.Cbte_nro);

/** La misma solicitud de una E, con su número y su `Id`: ARCA no la autoriza dos veces. */
const isSameSubmission = (pending: PendingRequest, request: SaleRequest) =>
  'Id' in pending &&
  'Id' in request &&
  pending.Cbte_Tipo === request.Cbte_Tipo &&
  pending.Punto_vta === request.Punto_vta &&
  pending.Cbte_nro === request.Cbte_nro &&
  pending.Id === request.Id;

/** Una que ya salió, todavía sin guardar ni cerrar. */
interface Found {
  /** Nunca tira. */
  readonly save: () => Promise<IssuedSave>;
  readonly sale: RepeatedSale;
}

/** Nunca tira: si la cola o ARCA no contestan, o algo inesperado falla, no frena. */
export function createRepeatedSaleGuard(options: RepeatedSaleOptions): RepeatedSaleGuard {
  const { abandoned, recorder, store } = options;
  const pendingRecorder = createPendingRecorder(store, options);
  const givenUp = abandoned ?? new Promise<never>(() => undefined);
  let hasGivenUp = false;
  /** Las que se vieron con su número libre, o ARCA no contestó, con el lugar de la venta que se va a mandar. */
  let unresolved: ReadonlyArray<{ readonly index: number; readonly pending: StoredPending }> = [];

  void abandoned?.then(() => (hasGivenUp = true));

  const isStopped = () => hasGivenUp || options.shouldStop?.() === true;

  /** No guarda ni cierra la que encuentra: eso va al final (`saved`). */
  async function look(index: number, pending: StoredPending): Promise<Found | undefined> {
    const sending = pendingRecorder.track(pending);
    const seen = await lookUp(pending, sending, options).catch(() => ({ kind: 'unknown' }) as const);

    if (isStopped()) {
      return undefined;
    }

    switch (seen.kind) {
      case 'issued': {
        const { cae, numero, unidentifiedReceiver } = seen;

        return {
          sale: { cae, index, numero, pending, unidentifiedReceiver },
          save: () => saveIssued(seen, sending, recorder).catch(() => ({})),
        };
      }
      case 'number-in-flight':
        // La está mandando otro ARCLI: la cierra él.
        return { sale: { cae: seen.cae, index, numero: seen.numero, pending }, save: async () => ({}) };
      case 'seen':
        // Lo que se vio de una que se está mandando lo anota quien la manda.
        if (pending.estado !== 'enviando') {
          await sending.looked(seen.event, givenUp);
        }

        if (seen.seen.kind === 'libre') {
          unresolved = [...unresolved, { index, pending }];
        }

        return undefined;
      case 'unknown':
        unresolved = [...unresolved, { index, pending }];

        return undefined;
    }
  }

  /**
   * Las guarda y las cierra, con todas ya consultadas. Si se cortó, ninguna: cerrada sin haberla mostrado, la próxima vez
   * no frenaría.
   */
  async function saved(found: readonly Found[]): Promise<readonly RepeatedSale[]> {
    if (isStopped()) {
      return [];
    }

    const sales: RepeatedSale[] = [];

    for (const { sale, save } of found) {
      sales.push({ ...sale, ...(await save()) });
    }

    return sales;
  }

  /** Dos pendientes con el mismo número son un solo comprobante: no vale por dos ventas del lote. */
  const isNew = (found: readonly Found[], { sale }: Found) => found.every((other) => other.sale.cae !== sale.cae);

  return {
    async check(sales) {
      if (sales.length === 0) {
        return [];
      }

      const read = async () => {
        return store.findAlike(sales.map(({ request }) => saleKeyOf(request)));
      };
      const alike = await Promise.race([read().catch(() => []), givenUp.then(() => [])]);
      const left = new Set(alike.filter((pending) => isUncertain(pending) && !options.seen?.includes(pending.id)));
      // La que repite una solicitud ya enviada no se compara con ninguna, tampoco con otra igual.
      const isSentBefore = (request: SaleRequest) =>
        alike.some(({ solicitud }) => solicitud !== undefined && isSameSubmission(solicitud, request));
      const found: Found[] = [];

      for (const { index, request } of sales.filter((sale) => !isSentBefore(sale.request))) {
        for (const pending of left) {
          if (isStopped()) {
            return [];
          }

          if (isEqualTo(pending, request)) {
            // Cada una vale por una sola venta: dos iguales del lote no se frenan con la misma.
            left.delete(pending);

            const repeated = await look(index, pending);

            if (repeated && isNew(found, repeated)) {
              found.push(repeated);
              break;
            }
          }
        }
      }

      return saved(found);
    },

    async recheck(index, request, onlyThis) {
      const { puntoVenta, tipo } = saleKeyOf(request);
      const isStale = ({ index: other, pending }: (typeof unresolved)[number]) =>
        pending.tipo === tipo &&
        pending.puntoVenta === puntoVenta &&
        pending.numero !== numberOf(request) &&
        (!onlyThis || other === index);
      const stale = unresolved.filter(isStale);
      const found: Found[] = [];

      unresolved = unresolved.filter((other) => !isStale(other));

      for (const other of stale) {
        if (isStopped()) {
          return [];
        }

        const repeated = found.some(({ sale }) => sale.index === other.index)
          ? undefined
          : await look(other.index, other.pending);

        if (repeated && isNew(found, repeated)) {
          found.push(repeated);
        }
      }

      // Una sola vez: lo que se vuelve a ver libre, o sin respuesta, no se mira otra vez.
      unresolved = unresolved.filter(({ pending }) => !stale.some((other) => other.pending === pending));

      return saved(found);
    },
  };
}
