import { isArcaDown } from '../../lib/errors/connection-error';
import { isPromptCancellation } from '../../lib/errors/prompt-cancellation';
import { isQueryCancelled } from '../../lib/errors/query-cancelled';

import type { VoucherRecord } from './voucher-record-store';

/*
 * De quién es un archivo de emitidos, que no lo dice: se consulta en ARCA uno de sus comprobantes. Antes, si alguno ya
 * está guardado de este CUIT, alcanza y no hace falta (lo mira quien llama).
 */

/** Lo que se le pregunta a ARCA, en el servicio de un comprobante. */
export interface OwnerArca {
  /** Los números de los puntos de venta que ARCA informa para web services. */
  readonly pointsOfSale: () => Promise<readonly number[]>;
  /** El CAE del comprobante de ese número (sin él, ARCA no lo informó); `undefined` si ARCA dice que no existe. */
  readonly query: (record: VoucherRecord) => Promise<{ readonly cae?: string } | undefined>;
}

/**
 * - `propio`: ARCA tiene ese comprobante con ese CAE.
 * - `ajeno`: en ese número tiene otro CAE (`cae`), o nada.
 * - `sin-comprobar`: no se pudo saber: ARCA no contestó (`cause`), o no tiene el número y su punto de venta no está entre
 *   los que informa para web services, así que no dice nada de los demás.
 */
export type FileOwner =
  | { readonly cae?: string; readonly kind: 'ajeno'; readonly record: VoucherRecord }
  | { readonly cause?: unknown; readonly kind: 'sin-comprobar'; readonly record: VoucherRecord }
  | { readonly kind: 'propio' };

/** Los de A, B y C primero: la E puede ir con otro certificado. De ese servicio, el más nuevo. */
function newestFirst(records: readonly VoucherRecord[]): VoucherRecord[] {
  const service = records.some(({ servicio }) => servicio === 'wsfe') ? 'wsfe' : 'wsfex';

  return records
    .filter(({ servicio }) => servicio === service)
    .toSorted((a, b) => b.fecha.localeCompare(a.fecha) || b.numero - a.numero);
}

/** Sin la lista igual se consulta, salvo que ARCA no conteste: sería esperar dos veces. */
async function informedPoints(arca: OwnerArca): Promise<ReadonlySet<number>> {
  try {
    return new Set(await arca.pointsOfSale());
  } catch (error) {
    if (isArcaDown(error) || isPromptCancellation(error) || isQueryCancelled(error)) {
      throw error;
    }

    return new Set();
  }
}

/** `open` arma la conexión del servicio: sin certificado también falla, y es "no se puede comprobar". */
export async function checkFileOwner(
  records: readonly VoucherRecord[],
  open: (service: string) => OwnerArca,
): Promise<FileOwner> {
  const candidates = newestFirst(records);
  let [record] = candidates;

  // Sin comprobantes para guardar no hay nada de otro.
  if (!record) {
    return { kind: 'propio' };
  }

  try {
    const arca = open(record.servicio);
    const points = await informedPoints(arca);

    record = candidates.find(({ puntoVenta }) => points.has(puntoVenta)) ?? record;

    const found = await arca.query(record);

    if (!found) {
      return { kind: points.has(record.puntoVenta) ? 'ajeno' : 'sin-comprobar', record };
    }

    if (found.cae === undefined) {
      return { kind: 'sin-comprobar', record };
    }

    return found.cae === record.cae ? { kind: 'propio' } : { cae: found.cae, kind: 'ajeno', record };
  } catch (cause) {
    if (isPromptCancellation(cause) || isQueryCancelled(cause)) {
      throw cause;
    }

    return { cause, kind: 'sin-comprobar', record };
  }
}
