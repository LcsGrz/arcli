import { AppError } from '../../lib/errors/app-error';
import { parseCuit } from '../../lib/identity/cuit';
import { parseDni } from '../../lib/identity/dni';
import { documentTypeCode } from '../catalog/arca-codes';
import { isExportVoucherType } from '../catalog/voucher-types';
import { findSameForeignClient, type ForeignReceiver, taxIdKey } from '../clients/client-country';
import { parseClientRef } from '../clients/client-rules';
import type { StoredClient } from '../clients/client-store';
import { isForeignClient } from '../clients/saved-client';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

/** De quién son los comprobantes: un cliente guardado, o solo un documento si no está en la agenda. */
export interface ClientFilter {
  readonly alias?: string;
  /** El id del cliente guardado: encuentra los que se le facturaron con `--cliente` y no tienen documento (la E). */
  readonly id?: string;
  /** La razón social, si es uno guardado. */
  readonly nombre?: string;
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
    const { alias, id, nombre, numeroDocumento } = await find(ref);

    return { alias, id, nombre, numeroDocumento };
  } catch (error) {
    const numeroDocumento = documentOf(ref);

    if (error instanceof AppError && error.code === 'CLIENT_NOT_FOUND' && numeroDocumento !== undefined) {
      return { numeroDocumento };
    }

    throw error;
  }
}

/** Los de ese cliente. `clients`: los guardados, para reconocer las E de uno del exterior que se trajeron de ARCA. */
export function recordsOfClient(
  filter: ClientFilter,
  records: readonly StoredVoucherRecord[],
  clients: readonly StoredClient[],
): StoredVoucherRecord[] {
  const fromArca = foreignRecordsOf(filter, records, clients);

  return records.filter((record) => isFromClient(filter, record) || fromArca.has(record));
}

/** La misma regla que `findByReceiver`: por el documento, o facturado a ese cliente guardado. */
function isFromClient({ id, numeroDocumento }: ClientFilter, record: StoredVoucherRecord): boolean {
  return (
    (numeroDocumento !== undefined && record.receptorNumeroDocumento === numeroDocumento) ||
    (id !== undefined && record.clienteId === id)
  );
}

/**
 * Las E sin cliente anotado (las traídas de ARCA, o emitidas sin `--cliente`) que son de este cliente del exterior,
 * según `findSameForeignClient`. Solo las seguras, porque suman en su total: una que también puede ser de otro cliente
 * guardado no entra, y las que coinciden sin el ID impositivo, tampoco si entre ellas hay más de una empresa.
 */
function foreignRecordsOf(
  { id }: ClientFilter,
  records: readonly StoredVoucherRecord[],
  clients: readonly StoredClient[],
): ReadonlySet<StoredVoucherRecord> {
  const client = clients.find((saved) => saved.id === id);

  if (!client || !isForeignClient(client)) {
    return new Set();
  }

  const same = records
    .filter(({ clienteId, tipo }) => clienteId === undefined && isExportVoucherType(tipo))
    .map((record) => ({ receiver: foreignReceiverOf(record), record }))
    .filter(({ receiver }) => isOnlyClient(client, receiver, clients));
  const byTaxId = same.filter(({ receiver }) => hasSameTaxId(client, receiver));
  const byName = same.filter(({ receiver }) => !hasSameTaxId(client, receiver));
  // Muchas tienen los mismos datos: se comparan los receptores distintos.
  const receivers = [...new Map(byName.map(({ receiver }) => [JSON.stringify(receiver), receiver])).values()];
  const isOneCompany = receivers.every((left, index) =>
    receivers.slice(index + 1).every((right) => findSameForeignClient([left], right) !== undefined),
  );

  return new Set([...byTaxId, ...(isOneCompany ? byName : [])].map(({ record }) => record));
}

/** El receptor de una E guardada, o que se va a emitir, para compararlo con `findSameForeignClient`. */
export function foreignReceiverOf(
  record: Pick<
    StoredVoucherRecord,
    'receptorCuitPais' | 'receptorDomicilio' | 'receptorIdImpositivo' | 'receptorNombre' | 'receptorPais'
  >,
): ForeignReceiver {
  return {
    cuitPais: record.receptorCuitPais,
    domicilio: record.receptorDomicilio,
    idImpositivo: record.receptorIdImpositivo,
    nombre: record.receptorNombre,
    pais: record.receptorPais,
  };
}

type LocalReceiver = Pick<StoredVoucherRecord, 'receptorNumeroDocumento' | 'receptorTipoDocumento'>;

/** En A, B y C: no es un consumidor final sin identificar. */
export const isIdentified = ({ receptorNumeroDocumento, receptorTipoDocumento }: LocalReceiver): boolean =>
  receptorTipoDocumento !== documentTypeCode('consumidor-final') && Number(receptorNumeroDocumento ?? 0) !== 0;

/** Si dos comprobantes son del mismo receptor: el mismo documento o, en la E, el mismo cliente del exterior. */
export const hasSameReceiver = (
  made: LocalReceiver & Parameters<typeof foreignReceiverOf>[0],
  voucher: LocalReceiver & Parameters<typeof foreignReceiverOf>[0] & Pick<StoredVoucherRecord, 'tipo'>,
): boolean =>
  isExportVoucherType(voucher.tipo)
    ? findSameForeignClient([foreignReceiverOf(made)], foreignReceiverOf(voucher)) !== undefined
    : made.receptorTipoDocumento === voucher.receptorTipoDocumento &&
      made.receptorNumeroDocumento === voucher.receptorNumeroDocumento;

function hasSameTaxId({ idImpositivo }: ForeignReceiver, receiver: ForeignReceiver): boolean {
  return (
    !!idImpositivo?.trim() &&
    receiver.idImpositivo !== undefined &&
    taxIdKey(idImpositivo) === taxIdKey(receiver.idImpositivo)
  );
}

/** Si el receptor es este cliente y no puede ser otro de los guardados. El mismo ID impositivo gana al nombre. */
function isOnlyClient(client: StoredClient, receiver: ForeignReceiver, clients: readonly StoredClient[]): boolean {
  const same = clients.filter((saved) => findSameForeignClient([saved], receiver) !== undefined);
  const byTaxId = same.filter((saved) => hasSameTaxId(saved, receiver));
  const [only, ...others] = byTaxId.length > 0 ? byTaxId : same;

  return only?.id === client.id && others.length === 0;
}
