import { hasNoReceiver, isEqualSale, type SaleRequest } from './pending-request';
import type { StoredPending } from './pending-store';
import { sendingTimeLeft } from './pending-times';
import { isDoubtful, isRepeated, oldestFirst } from './pending-transitions';

/*
 * Qué pendientes pueden ser la misma venta cargada dos veces. `alike` son siempre los de `PendingStore.findAlike`: el
 * mismo tipo, punto de venta, total y moneda.
 */

/** Si ya se había mandado en `at`. Si se mandó más de una vez no se sabe cuándo fue la primera: vale que sí. */
const wasSentBy = ({ enviadoAntes, enviadoEl }: StoredPending, at: string): boolean =>
  enviadoEl !== undefined && (enviadoAntes || enviadoEl <= at);

/**
 * Si dos iguales pueden ser la misma venta: la segunda se cargó con la primera todavía abierta, así que quien la cargó no
 * sabía si había salido. No, si las dos se dejaron pendientes y la primera todavía no se había mandado, porque ahí sí se
 * sabe, ni si son de un lote. Vale para los dos lados: cualquiera de las dos puede salir primero.
 */
function mayBeSame(a: StoredPending, b: StoredPending): boolean {
  const [older, newer] = oldestFirst(a, b) <= 0 ? [a, b] : [b, a];

  return (
    a.id !== b.id &&
    (a.origen === 'emision' || b.origen === 'emision' || wasSentBy(older, newer.creadoEl)) &&
    (a.lote === undefined || a.lote.id !== b.lote?.id) &&
    (older.cerradoEl === undefined || older.cerradoEl >= newer.creadoEl)
  );
}

/**
 * Las que pueden ser `pending`, que va con `request`, sin las emitidas que la persona ya dijo que son otra venta.
 * `requestOf`: con qué va cada una, si se sabe.
 *
 * De una programada a consumidor final sin documento, ninguna: un precio fijo repetido es otra venta, y al emitir la otra a
 * mano ya se avisó (`findScheduledAlike`).
 */
export const sameSalesOf = (
  pending: StoredPending,
  request: SaleRequest,
  alike: readonly StoredPending[],
  requestOf: (other: StoredPending) => SaleRequest | undefined,
): readonly StoredPending[] =>
  pending.contexto?.programada && hasNoReceiver(request)
    ? []
    : alike.filter((other) => {
        const sent = requestOf(other);

        return (
          mayBeSame(pending, other) &&
          !(other.cae !== undefined && pending.hallazgo?.otras?.includes(other.cae)) &&
          sent !== undefined &&
          isEqualSale(sent, request)
        );
      });

/** Se vio su número libre cuando su solicitud ya no podía llegar: no está emitida, y solo sale si se la manda de nuevo. */
const isKnownFree = ({ enviadoEl, estado, verificadoEl }: StoredPending): boolean =>
  estado === 'sin-confirmar' &&
  enviadoEl !== undefined &&
  verificadoEl !== undefined &&
  sendingTimeLeft(enviadoEl, new Date(verificadoEl)) === undefined;

/**
 * Si `other` puede estar emitida, o llegar a estarlo, sin que se la mande de nuevo: hay que resolverla antes de mandar
 * `pending`. También si ARCA tiene en su número una que puede ser esa. Con el mismo número no: ARCA autoriza una sola.
 */
export function isUncertain(other: StoredPending, pending: StoredPending): boolean {
  if (other.estado === 'sin-confirmar') {
    return !isKnownFree(other) && (pending.numero === undefined || other.numero !== pending.numero);
  }

  return other.estado === 'enviando' || (isDoubtful(other) && !isRepeated(other));
}
