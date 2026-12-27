import type { BatchRows } from '../../lib/text/batch-place';
import { findLimitWarning, type LimitWarningInput } from '../billed-summary/limit-warning';
import type { PendingStore } from '../pending/pending-store';
import { findScheduledAlike } from '../pending/scheduled';
import { scheduledAlikeNotice } from '../pending/scheduled.presenter';

import { findRepeatedVouchers } from './repeated-voucher';
import type { VoucherToIssue } from './voucher-to-issue';

/**
 * Los avisos de la vista previa que salen de lo guardado en esta computadora, sin ARCA: los de cada comprobante, en su
 * orden. Lo arma quien llama a la vista previa (`savedWarningsFor`). Un aviso nuevo de este tipo se suma en `findSavedWarnings`.
 */
export type SavedWarnings = (vouchers: readonly VoucherToIssue[]) => Promise<ReadonlyArray<readonly string[]>>;

export interface SavedWarningsInput extends Omit<LimitWarningInput, 'vouchers'> {
  readonly pendings: Pick<PendingStore, 'findAlike'>;
  /** La fila de cada lugar, si vino de una planilla. */
  readonly rows?: BatchRows;
  /** Los del lote, o el único. */
  readonly vouchers: readonly VoucherToIssue[];
}

/** Si ya hay uno igual, emitido o programado, en cada uno, y si se pasa el tope del monotributo, una vez, en el primero. */
export async function findSavedWarnings(input: SavedWarningsInput): Promise<ReadonlyArray<readonly string[]>> {
  const repeated = await findRepeatedVouchers(input.vouchers, input.records, input.rows);
  const scheduled = await findScheduledAlike(
    input.vouchers.map(({ request }) => request),
    input.pendings,
  ).catch(() => []);
  const limit = await findLimitWarning(input);

  return repeated.map((warnings, position) => [
    ...warnings,
    ...(scheduled[position] ?? []).map((pending) => scheduledAlikeNotice(pending, input.environment)),
    ...(limit && position === 0 ? [limit] : []),
  ]);
}
