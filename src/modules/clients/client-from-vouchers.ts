import type { ReceiverVoucher, VoucherRecordStore } from '../vouchers/voucher-record-store';

import type { ClientWriteOptions } from './client-actions';
import type { ClientData, ClientStore, StoredClient } from './client-store';

/** Un receptor de lo guardado que todavía no es cliente, con lo que se guardaría. */
export interface ClientCandidate {
  /** Cuántos comprobantes vigentes tiene en esta computadora. */
  readonly cantidad: number;
  /** Lo que se guarda si se elige: los datos de su último comprobante. */
  readonly data: ClientData;
  /** Su último comprobante, de donde salen los datos. */
  readonly ultimo: ReceiverVoucher;
}

export type ClientCandidates =
  | { readonly candidates: readonly ClientCandidate[]; readonly kind: 'found' }
  | { readonly kind: 'all-saved' }
  | { readonly kind: 'none' };

export type ClientFromVoucherResult =
  | {
      readonly candidate: ClientCandidate;
      readonly client: StoredClient;
      readonly kind: 'created';
      readonly warnings: readonly string[];
    }
  | { readonly candidate: ClientCandidate; readonly error: unknown; readonly kind: 'failed' };

export function clientDataFromReceiver(_ultimo: ReceiverVoucher): ClientData | undefined {
  throw new Error('Todavía no: tests primero.');
}

export async function findClientCandidates(_ports: {
  readonly clients: Pick<ClientStore, 'list'>;
  readonly vouchers: Pick<VoucherRecordStore, 'listReceivers'>;
}): Promise<ClientCandidates> {
  throw new Error('Todavía no: tests primero.');
}

export async function addClientsFromVouchers(
  _store: ClientStore,
  _chosen: readonly ClientCandidate[],
  _options: ClientWriteOptions,
): Promise<readonly ClientFromVoucherResult[]> {
  throw new Error('Todavía no: tests primero.');
}
