import { serializeError } from '../../lib/errors/serialize-error';
import { failureOf, isLasting, type LocalSaveFailureReason } from '../vouchers/voucher-record-saving';

import type { NewPending, PendingStore, StoredPending } from './pending-store';

/*
 * Dejar pendiente lo que no se llegó a mandar porque ARCA no contesta. Quien arma la lista (`emitBatch`, o una vista
 * previa que falló) es quien sabe que no se mandó: acá solo se guarda.
 */

/** Un comprobante que no se llegó a mandar, listo para la cola. */
export interface UnsentVoucher {
  /** Su lugar en el lote, desde 1; 1 si es uno suelto. */
  readonly index: number;
  readonly pending: NewPending;
  /** Se pidió mandarlo por email: la cola no lo guarda. */
  readonly withEmail?: boolean;
}

/** Lo que pasó al dejarlos pendientes, en el orden de la lista. */
export interface LeftPendings {
  readonly notSaved: ReadonlyArray<{ readonly index: number; readonly reason: LocalSaveFailureReason }>;
  readonly saved: ReadonlyArray<{ readonly id: string; readonly index: number; readonly withEmail?: boolean }>;
}

/** Nunca lanza. Después de una falla que no se arregla en la misma corrida, no se vuelve a esperar la base. */
export async function leavePending(
  store: Pick<PendingStore, 'create'>,
  unsent: readonly UnsentVoucher[],
): Promise<LeftPendings> {
  const saved: Array<LeftPendings['saved'][number]> = [];
  const notSaved: Array<LeftPendings['notSaved'][number]> = [];
  let lasting: LocalSaveFailureReason | undefined;

  for (const { index, pending, withEmail } of unsent) {
    if (lasting) {
      notSaved.push({ index, reason: lasting });
      continue;
    }

    try {
      const { id } = await store.create(pending);

      saved.push({ id, index, ...(withEmail ? { withEmail } : {}) });
    } catch (error) {
      const { reason } = failureOf(error);

      lasting = isLasting(reason) ? reason : undefined;
      notSaved.push({ index, reason });
    }
  }

  return { notSaved, saved };
}

/** El error que se guarda: el código y el texto de su `--json`, nunca el objeto, que puede traer la solicitud. */
export function pendingErrorOf(error: unknown): NonNullable<StoredPending['error']> {
  const { codigo, error: texto } = serializeError(error);

  return { codigo, texto };
}
