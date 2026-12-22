import { AppError } from '../../lib/errors/app-error';
import { parseCuit } from '../../lib/identity/cuit';
import { parseDni } from '../../lib/identity/dni';
import { parseClientRef } from '../clients/client-rules';
import type { StoredClient } from '../clients/client-store';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

/** De quién son los comprobantes: un cliente guardado, o solo un documento si no está en la agenda. */
export interface ClientFilter {
  readonly alias?: string;
  /** El id del cliente guardado: encuentra los que se le facturaron con `--cliente` y no tienen documento (la E). */
  readonly id?: string;
  /** Solo dígitos. */
  readonly numeroDocumento?: string;
}

/** El CUIT, CUIL o DNI escrito, o `undefined` si no es ninguno. */
function documentOf(ref: string): string | undefined {
  const { kind, value } = parseClientRef(ref);

  return kind === 'document' && (parseCuit(value).ok || parseDni(value).ok) ? value : undefined;
}

/**
 * El cliente de `--cliente`: uno guardado (`find`, como al facturar) o, si no está, el documento escrito. Un alias que no
 * existe es el `CLIENT_NOT_FOUND` de `find`.
 */
export async function resolveClientFilter(
  ref: string,
  find: (ref: string) => Promise<StoredClient>,
): Promise<ClientFilter> {
  try {
    const { alias, id, numeroDocumento } = await find(ref);

    return { alias, id, numeroDocumento };
  } catch (error) {
    const numeroDocumento = documentOf(ref);

    if (error instanceof AppError && error.code === 'CLIENT_NOT_FOUND' && numeroDocumento !== undefined) {
      return { numeroDocumento };
    }

    throw error;
  }
}

/** La misma regla que `findByReceiver`: por el documento, o facturado a ese cliente guardado. */
export function isFromClient(
  { id, numeroDocumento }: ClientFilter,
  record: Pick<StoredVoucherRecord, 'clienteId' | 'receptorNumeroDocumento'>,
): boolean {
  return (
    (numeroDocumento !== undefined && record.receptorNumeroDocumento === numeroDocumento) ||
    (id !== undefined && record.clienteId === id)
  );
}
