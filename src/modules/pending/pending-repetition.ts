import { isEqualSale, type SaleRequest } from './pending-request';
import { isDoubtful } from './pending-retry-results';
import type { StoredPending } from './pending-store';
import { isRepeated } from './pending-transitions';

/*
 * Qué pendientes pueden ser la misma venta que otra que se cargó después. `alike` son siempre los de
 * `PendingStore.findAlike`: el mismo tipo, punto de venta, total y moneda.
 */

/** Si `other` se cargó y se mandó después que `pending`, y no en su mismo lote: puede ser la misma venta, repetida. */
const isLaterEmission = (pending: StoredPending, other: StoredPending): boolean =>
  other.id !== pending.id &&
  other.origen === 'emision' &&
  other.creadoEl > pending.creadoEl &&
  (pending.lote === undefined || other.lote?.id !== pending.lote.id);

/** Si una puede ser la repetición de la otra: entonces una tercera puede ser las dos a la vez. */
export const mayRepeat = (a: StoredPending, b: StoredPending): boolean =>
  isLaterEmission(a, b) || isLaterEmission(b, a);

/** Las que pueden ser `pending`, que va con `request`, cargada otra vez. */
export const repetitionsOf = (
  pending: StoredPending,
  request: SaleRequest,
  alike: readonly StoredPending[],
): readonly StoredPending[] =>
  alike.filter(
    (other) =>
      isLaterEmission(pending, other) && other.solicitud !== undefined && isEqualSale(other.solicitud, request),
  );

/** Se mandó y no se sabe si es la que salió: tampoco si ARCA tiene en su número una que puede ser esa. */
export const isUncertain = (pending: StoredPending): boolean =>
  pending.estado === 'sin-confirmar' || pending.estado === 'enviando' || (isDoubtful(pending) && !isRepeated(pending));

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
      !mayRepeat(pending, other),
  );

/**
 * Cuántos pendientes iguales había, además de `pending`, cuando se emitió la que lo retuvo, sin los que retiene por su
 * cuenta: puede ser cualquiera de ellos. Los que después se emitieron también cuentan; los descartados, no.
 */
export function countOthersLike(pending: StoredPending, alike: readonly StoredPending[]): number {
  const issued = alike.find(({ cae }) => cae !== undefined && cae === pending.hallazgo?.cae);

  return issued === undefined
    ? 0
    : alike.filter(
        (other) =>
          other.id !== pending.id &&
          other.id !== issued.id &&
          other.receptor === issued.receptor &&
          other.estado !== 'descartado' &&
          other.creadoEl < issued.creadoEl &&
          (other.cerradoEl === undefined || other.cerradoEl >= issued.creadoEl) &&
          other.hallazgo?.cae !== issued.cae &&
          !mayRepeat(pending, other),
      ).length;
}
