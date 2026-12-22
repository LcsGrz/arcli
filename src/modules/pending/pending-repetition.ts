import { isEqualSale, type SaleRequest } from './pending-request';
import { isDoubtful } from './pending-retry-results';
import type { StoredPending } from './pending-store';
import { sendingTimeLeft } from './pending-times';
import { isRepeated, oldestFirst } from './pending-transitions';

/*
 * Qué pendientes pueden ser la misma venta cargada dos veces. `alike` son siempre los de `PendingStore.findAlike`: el
 * mismo tipo, punto de venta, total y moneda.
 */

/**
 * Si dos iguales pueden ser la misma venta: la segunda se cargó con la primera todavía abierta, así que quien la cargó no
 * sabía si había salido. No, si las dos se dejaron pendientes sin mandarlas, porque ahí sí se sabe, ni si son de un lote.
 * Vale para los dos lados: cualquiera de las dos puede salir primero.
 */
export function mayBeSame(a: StoredPending, b: StoredPending): boolean {
  const [older, newer] = oldestFirst(a, b) <= 0 ? [a, b] : [b, a];

  return (
    a.id !== b.id &&
    (a.origen === 'emision' || b.origen === 'emision') &&
    (a.lote === undefined || a.lote.id !== b.lote?.id) &&
    (older.cerradoEl === undefined || older.cerradoEl >= newer.creadoEl)
  );
}

/** Las que pueden ser `pending`, que va con `request`. `requestOf`: con qué va cada una, si se sabe. */
export const sameSalesOf = (
  pending: StoredPending,
  request: SaleRequest,
  alike: readonly StoredPending[],
  requestOf: (other: StoredPending) => SaleRequest | undefined,
): readonly StoredPending[] =>
  alike.filter((other) => {
    const sent = requestOf(other);

    return mayBeSame(pending, other) && sent !== undefined && isEqualSale(sent, request);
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

/**
 * Si `issued` ya retuvo como repetida a otro pendiente igual, que se haya resuelto o no: es, a lo sumo, uno de los dos. Uno
 * que puede ser la misma venta que `pending` no cuenta, porque `issued` puede ser los dos. Tampoco uno dudoso por su propio
 * número.
 */
export const isTakenByOther = (
  issued: StoredPending,
  pending: StoredPending,
  alike: readonly StoredPending[],
): boolean =>
  alike.some(
    (other) =>
      other.id !== pending.id &&
      other.receptor === issued.receptor &&
      other.hallazgo?.cae === issued.cae &&
      other.hallazgo?.numero !== other.numero &&
      !mayBeSame(pending, other),
  );

/**
 * Cuántos pendientes iguales, además de `pending`, podían ser la emitida que lo retuvo, sin los que retiene por su cuenta.
 * Los que después se emitieron también cuentan; los descartados, no.
 */
export function countOthersLike(pending: StoredPending, alike: readonly StoredPending[]): number {
  const issued = alike.find(({ cae }) => cae !== undefined && cae === pending.hallazgo?.cae);

  return issued === undefined
    ? 0
    : alike.filter(
        (other) =>
          other.id !== pending.id &&
          other.receptor === issued.receptor &&
          other.estado !== 'descartado' &&
          other.hallazgo?.cae !== issued.cae &&
          mayBeSame(issued, other) &&
          !mayBeSame(pending, other),
      ).length;
}
