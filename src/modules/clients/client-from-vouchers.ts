import { documentTypeCode, ivaConditionFromCode } from '../billing/arca-codes';
import type { ReceiverVoucher, VoucherReceiver, VoucherRecordStore } from '../vouchers/voucher-record-store';

import { addClient, type ClientWriteOptions } from './client-actions';
import { findSameForeignClient } from './client-country';
import type { ClientInput } from './client-input';
import type { ClientData, ClientStore, StoredClient } from './client-store';

/**
 * "Agregar desde tus comprobantes" (Clientes en el asistente; diseño de clientes, "Completar desde lo emitido"): los
 * receptores de los comprobantes guardados en esta computadora que todavía no son clientes, para elegir cuáles
 * guardar. Nunca se crea un cliente sin elegirlo. Reglas propias de ARCLI, no de ARCA.
 */

/**
 * Un receptor de lo guardado que todavía no es cliente, con lo que se guardaría.
 *
 * @internal Hasta que lo use la pantalla del asistente (Clientes, "Agregar desde tus comprobantes").
 */
export interface ClientCandidate {
  /** Cuántos comprobantes vigentes tiene en esta computadora (facturas, notas y recibos). */
  readonly cantidad: number;
  /** Lo que se guarda si se elige: los datos de su último comprobante (`clientDataFromReceiver`). */
  readonly data: ClientData;
  /** Su último comprobante, de donde salen los datos. */
  readonly ultimo: ReceiverVoucher;
}

/**
 * Lo que hay para ofrecer:
 *
 * - `found`: los candidatos, del que tiene más comprobantes al que tiene menos;
 * - `all-saved`: hay receptores, pero todos ya son clientes;
 * - `none`: no hay comprobantes guardados con un receptor que se pueda guardar (sin comprobantes, o solo a consumidor
 *   final sin identificar o con un documento que la base de clientes no acepta).
 *
 * @internal Hasta que lo use la pantalla del asistente (Clientes, "Agregar desde tus comprobantes").
 */
export type ClientCandidates =
  | { readonly candidates: readonly ClientCandidate[]; readonly kind: 'found' }
  | { readonly kind: 'all-saved' }
  | { readonly kind: 'none' };

/**
 * Qué pasó con cada elegido, en el orden en que se eligieron.
 *
 * @internal Hasta que lo use la pantalla del asistente (Clientes, "Agregar desde tus comprobantes").
 */
export type ClientFromVoucherResult =
  | {
      readonly candidate: ClientCandidate;
      readonly client: StoredClient;
      readonly kind: 'created';
      /** Los de `addClient`: el padrón que falló o que no se consultó. */
      readonly warnings: readonly string[];
    }
  | { readonly candidate: ClientCandidate; readonly error: unknown; readonly kind: 'failed' };

/** Los documentos que acepta la base de clientes (client-validation.ts): CUIT, CUIL y DNI. */
const CLIENT_DOCUMENT_TYPES = {
  [documentTypeCode('cuit')]: 'cuit',
  [documentTypeCode('cuil')]: 'cuil',
  [documentTypeCode('dni')]: 'dni',
} as const satisfies Readonly<Record<number, keyof ClientInput>>;

type ClientDocumentField = (typeof CLIENT_DOCUMENT_TYPES)[keyof typeof CLIENT_DOCUMENT_TYPES];

function documentFieldOf(tipo: number | undefined): ClientDocumentField | undefined {
  return tipo === undefined
    ? undefined
    : (CLIENT_DOCUMENT_TYPES as Readonly<Record<number, ClientDocumentField>>)[tipo];
}

/**
 * Los datos del cliente desde el receptor de un comprobante guardado, como quedaron en él. De A, B o C: el documento
 * (solo CUIT, CUIL o DNI: otro tipo, como el consumidor final, no se puede guardar), la condición de IVA (si es una de
 * la tabla de ARCLI), la razón social y el domicilio que tenga. Sin documento (la E): el país, el CUIT del país, el ID
 * impositivo, el nombre y el domicilio. `undefined` si no hay a quién guardar.
 *
 * @internal Hasta que lo use la pantalla del asistente (Clientes, "Agregar desde tus comprobantes").
 */
export function clientDataFromReceiver(ultimo: ReceiverVoucher): ClientData | undefined {
  const common: ClientData = {
    ...(ultimo.receptorDomicilio === undefined ? {} : { domicilio: ultimo.receptorDomicilio }),
    ...(ultimo.receptorNombre === undefined ? {} : { nombre: ultimo.receptorNombre }),
  };
  const document = ultimo.receptorNumeroDocumento;

  if (document !== undefined) {
    const field = documentFieldOf(ultimo.receptorTipoDocumento);

    if (field === undefined || !/^\d+$/.test(document) || /^0+$/.test(document)) {
      return undefined;
    }

    const known = ivaConditionFromCode(ultimo.receptorCondicionIva) !== undefined;

    return {
      ...common,
      ...(known ? { condicionIva: ultimo.receptorCondicionIva } : {}),
      // Sin los ceros de adelante, como se guarda y se busca en clientes.db (`parseClientRef`).
      numeroDocumento: document.replace(/^0+/, ''),
      tipoDocumento: ultimo.receptorTipoDocumento,
    };
  }

  if (ultimo.receptorPais === undefined || (ultimo.receptorIdImpositivo === undefined && common.nombre === undefined)) {
    return undefined;
  }

  return {
    ...common,
    ...(ultimo.receptorCuitPais === undefined ? {} : { cuitPais: ultimo.receptorCuitPais }),
    ...(ultimo.receptorIdImpositivo === undefined ? {} : { idImpositivo: ultimo.receptorIdImpositivo }),
    pais: ultimo.receptorPais,
  };
}

/**
 * Si el receptor ya es un cliente vigente: el mismo número de documento (sea CUIT, CUIL o DNI, como en clientes.db);
 * del exterior, el mismo según `findSameForeignClient`; o, cualquiera, uno al que se le facturó con `--cliente` (un
 * cliente que después se editó sigue siendo el mismo; uno eliminado ya no está).
 */
function isAlreadyClient(receiver: VoucherReceiver, data: ClientData, clients: readonly StoredClient[]): boolean {
  if (receiver.clienteIds.some((id) => clients.some((client) => client.id === id))) {
    return true;
  }

  if (data.numeroDocumento !== undefined) {
    return clients.some((client) => client.numeroDocumento === data.numeroDocumento);
  }

  return findSameForeignClient(clients, data) !== undefined;
}

/**
 * Los receptores de los comprobantes guardados que todavía no son clientes (`ClientCandidates`). Lee cada base una
 * sola vez; si una no se puede leer, corta con su error (`LocalDataError`).
 *
 * @internal Hasta que lo use la pantalla del asistente (Clientes, "Agregar desde tus comprobantes").
 */
export async function findClientCandidates(ports: {
  readonly clients: Pick<ClientStore, 'list'>;
  readonly vouchers: Pick<VoucherRecordStore, 'listReceivers'>;
}): Promise<ClientCandidates> {
  const receivers = (await ports.vouchers.listReceivers()).flatMap((receiver) => {
    const data = clientDataFromReceiver(receiver.ultimo);

    return data === undefined ? [] : [{ data, receiver }];
  });

  if (receivers.length === 0) {
    return { kind: 'none' };
  }

  const clients = await ports.clients.list();
  const candidates = receivers
    .filter(({ data, receiver }) => !isAlreadyClient(receiver, data, clients))
    .map(({ data, receiver }) => ({ cantidad: receiver.cantidad, data, ultimo: receiver.ultimo }));

  return candidates.length === 0 ? { kind: 'all-saved' } : { candidates, kind: 'found' };
}

/** Lo de un candidato como lo escribiría quien agrega un cliente: lo que recibe `addClient`. */
function clientInputOf(data: ClientData): ClientInput {
  const field = documentFieldOf(data.tipoDocumento);
  const condition = ivaConditionFromCode(data.condicionIva);

  return {
    ...(condition === undefined ? {} : { condicionIva: condition }),
    ...(data.cuitPais === undefined ? {} : { cuitPais: data.cuitPais }),
    ...(field === undefined || data.numeroDocumento === undefined ? {} : { [field]: data.numeroDocumento }),
    ...(data.domicilio === undefined ? {} : { domicilio: data.domicilio }),
    ...(data.idImpositivo === undefined ? {} : { idImpositivo: data.idImpositivo }),
    ...(data.nombre === undefined ? {} : { nombre: data.nombre }),
    ...(data.pais === undefined ? {} : { paisDestino: String(data.pais) }),
  };
}

/**
 * Guarda los elegidos, de a uno y con el mismo camino que "Agregar un cliente" (`addClient`: valida, no repite un
 * documento y completa desde el padrón lo que falta si `options.padron` lo permite). Uno que falla (ya guardado por
 * otro ARCLI en el medio, un documento inválido, la base) no corta los demás: vuelve como `failed` con su error. Lo
 * que no se eligió no se toca.
 *
 * @internal Hasta que lo use la pantalla del asistente (Clientes, "Agregar desde tus comprobantes").
 */
export async function addClientsFromVouchers(
  store: ClientStore,
  chosen: readonly ClientCandidate[],
  options: ClientWriteOptions,
): Promise<readonly ClientFromVoucherResult[]> {
  const results: ClientFromVoucherResult[] = [];

  for (const candidate of chosen) {
    try {
      const { client, warnings } = await addClient(store, clientInputOf(candidate.data), options);

      results.push({ candidate, client, kind: 'created', warnings });
    } catch (error) {
      results.push({ candidate, error, kind: 'failed' });
    }
  }

  return results;
}
