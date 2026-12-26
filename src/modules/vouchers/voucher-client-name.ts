import { isPassportDocumentType } from '../catalog/arca-codes';

import type { StoredVoucherRecord } from './voucher-record-store';

/**
 * Un comprobante guardado sin el nombre del receptor (lo traído de ARCA en A, B y C no lo trae), con el del cliente
 * guardado con su documento, si está. `onNameless`: el documento de un cliente que está guardado sin nombre.
 */
export async function withClientName(
  record: StoredVoucherRecord,
  findClient: (numeroDocumento: string) => Promise<{ readonly nombre?: string } | undefined>,
  onNameless?: (numeroDocumento: string) => void,
): Promise<StoredVoucherRecord> {
  const document = record.receptorNumeroDocumento;

  if (!lacksClientName(record) || document === undefined) {
    return record;
  }

  const client = await findClient(document);
  const name = client?.nombre?.trim();

  if (client && !name) {
    onNameless?.(document);
  }

  return name ? { ...record, receptorNombre: name } : record;
}

/**
 * Si no tiene el nombre y sí un documento con que buscarlo (el de un consumidor final sin identificar es 0). Con un
 * pasaporte no se busca (`isPassportDocumentType`).
 */
export function lacksClientName({
  receptorNombre,
  receptorNumeroDocumento,
  receptorTipoDocumento,
}: StoredVoucherRecord): boolean {
  return (
    !receptorNombre?.trim() &&
    !!receptorNumeroDocumento &&
    !/^0*$/.test(receptorNumeroDocumento) &&
    !isPassportDocumentType(receptorTipoDocumento)
  );
}
