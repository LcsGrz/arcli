import { documentTypeCode, ivaConditionFromCode } from '../billing/arca-codes';
import type { ExportCountry } from '../export/export.types';
import { isLasting } from '../vouchers/voucher-record-saving';
import type { ReceiverVoucher, VoucherRecordStore } from '../vouchers/voucher-record-store';

import { addClient, type ClientWriteOptions } from './client-actions';
import { clientCountryName, extrasWithCountry, findSameForeignClient } from './client-country';
import type { ClientInput } from './client-input';
import { type ClientPadronOptions, padronCuitOf } from './client-padron';
import type { ClientData, ClientStore, StoredClient } from './client-store';
import { localDataReasonOf } from './client-to-save';

/**
 * "Agregar desde tus comprobantes" (Clientes en el asistente; diseño de clientes, "Completar desde lo emitido"): los
 * receptores de los comprobantes guardados en esta computadora que todavía no son clientes, para elegir cuáles
 * guardar. Nunca se crea un cliente sin elegirlo. Reglas propias de ARCLI, no de ARCA.
 */

/**
 * Un receptor de lo guardado que todavía no es cliente, con lo que se guardaría.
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
 */
export type ClientCandidates =
  | { readonly candidates: readonly ClientCandidate[]; readonly kind: 'found' }
  | { readonly kind: 'all-saved' }
  | { readonly kind: 'none' };

/**
 * Qué pasó con cada elegido, en el orden en que se eligieron:
 *
 * - `created`, con los avisos del padrón de ese cliente (el que no se consultó en testing, el CUIT que no figura);
 * - `already-saved`: del exterior, ya hay un cliente que es el mismo (`findSameForeignClient`), guardado antes o en esta
 *   misma serie; no se crea otro;
 * - `failed`, con el error (un dato que la agenda no acepta, el documento que otro ARCLI guardó en el medio, la base);
 * - `skipped`: no se intentó, porque antes falló la base de clientes de una forma que no se arregla sola.
 */
export type ClientFromVoucherResult =
  | {
      readonly candidate: ClientCandidate;
      readonly client: StoredClient;
      readonly kind: 'created';
      readonly warnings: readonly string[];
    }
  | { readonly candidate: ClientCandidate; readonly client: StoredClient; readonly kind: 'already-saved' }
  | { readonly candidate: ClientCandidate; readonly error: unknown; readonly kind: 'failed' }
  | { readonly candidate: ClientCandidate; readonly kind: 'skipped' };

/** Lo que pasó al guardar los elegidos. */
export interface ClientsFromVouchersOutcome {
  /**
   * La falla de la base de clientes que cortó la serie (tomada por otro ARCLI, solo lectura, el disco lleno): ese
   * elegido es `failed` y los que siguen, `skipped`.
   */
  readonly baseFailure?: unknown;
  /**
   * La primera falla del padrón (ARCA que no responde, sin certificado, el servicio sin autorizar): desde ahí no se
   * consultó más y los que siguen se guardaron con los datos de su comprobante, sin completar.
   */
  readonly padronFailure?: unknown;
  readonly results: readonly ClientFromVoucherResult[];
}

/** Cómo se guardan los elegidos: como `addClient`, y qué error corta la serie entera. */
export interface ClientsFromVouchersOptions extends ClientWriteOptions {
  /** Un error que no es una falla sino un corte (Ctrl+C mientras se consulta ARCA): se relanza y no sigue con nadie. */
  readonly isInterruption?: (error: unknown) => boolean;
}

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
 * @internal Exportado para los tests.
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

  // Un cliente del exterior se guarda con su nombre: sin nombre no hay a quién ofrecer.
  if (ultimo.receptorPais === undefined || common.nombre === undefined) {
    return undefined;
  }

  return {
    ...common,
    ...(ultimo.receptorCuitPais === undefined ? {} : { cuitPais: ultimo.receptorCuitPais }),
    ...(ultimo.receptorIdImpositivo === undefined ? {} : { idImpositivo: ultimo.receptorIdImpositivo }),
    pais: ultimo.receptorPais,
  };
}

/** Un receptor con lo que se guardaría y los clientes con que se le facturó. */
interface Receiver {
  readonly cantidad: number;
  readonly clienteIds: readonly string[];
  readonly data: ClientData;
  readonly ultimo: ReceiverVoucher;
}

/**
 * Si el receptor ya es un cliente vigente: el mismo número de documento (sea CUIT, CUIL o DNI, como en clientes.db);
 * del exterior, el mismo según `findSameForeignClient`; o, cualquiera, uno al que se le facturó con `--cliente` (un
 * cliente que después se editó sigue siendo el mismo; uno eliminado ya no está).
 */
function isAlreadyClient(receiver: Receiver, clients: readonly StoredClient[]): boolean {
  if (receiver.clienteIds.some((id) => clients.some((client) => client.id === id))) {
    return true;
  }

  if (receiver.data.numeroDocumento !== undefined) {
    return clients.some((client) => client.numeroDocumento === receiver.data.numeroDocumento);
  }

  return findSameForeignClient(clients, receiver.data) !== undefined;
}

/** El comprobante más nuevo primero, como `listReceivers`: fecha, número, punto de venta y tipo. */
function newestFirst(a: ReceiverVoucher, b: ReceiverVoucher): number {
  return b.fecha.localeCompare(a.fecha) || b.numero - a.numero || b.puntoVenta - a.puntoVenta || b.tipo - a.tipo;
}

const isForeignData = (data: ClientData) => data.numeroDocumento === undefined && data.pais !== undefined;

/** Si dos receptores del exterior son el mismo cliente: `findSameForeignClient` en cualquiera de los dos sentidos. */
function sameForeign(a: ClientData, b: ClientData): boolean {
  return findSameForeignClient([a], b) !== undefined || findSameForeignClient([b], a) !== undefined;
}

/**
 * Junta los receptores del exterior que son el mismo cliente según `findSameForeignClient` (sin tildes ni mayúsculas,
 * sin espacios de más, y uno sin CUIT del país con uno que lo tiene), que la base agrupa por separado: suma sus
 * comprobantes y se queda con los datos del último. Después vuelve a ordenar, como `listReceivers`.
 */
function mergeSameForeign(receivers: readonly Receiver[]): Receiver[] {
  const merged: Receiver[] = [];

  for (const receiver of receivers) {
    const index = isForeignData(receiver.data)
      ? merged.findIndex((other) => isForeignData(other.data) && sameForeign(other.data, receiver.data))
      : -1;
    const other = merged[index];

    if (other === undefined) {
      merged.push(receiver);
      continue;
    }

    const newer = newestFirst(other.ultimo, receiver.ultimo) <= 0 ? other : receiver;

    merged[index] = {
      cantidad: other.cantidad + receiver.cantidad,
      clienteIds: [...new Set([...other.clienteIds, ...receiver.clienteIds])],
      data: newer.data,
      ultimo: newer.ultimo,
    };
  }

  return merged.toSorted((a, b) => b.cantidad - a.cantidad || newestFirst(a.ultimo, b.ultimo));
}

/**
 * Los receptores de los comprobantes guardados que todavía no son clientes (`ClientCandidates`), con los del exterior
 * que son el mismo juntos. Lee cada base una sola vez; si una no se puede leer, corta con su error (`LocalDataError`).
 */
export async function findClientCandidates(ports: {
  readonly clients: Pick<ClientStore, 'list'>;
  readonly vouchers: Pick<VoucherRecordStore, 'listReceivers'>;
}): Promise<ClientCandidates> {
  const receivers = mergeSameForeign(
    (await ports.vouchers.listReceivers()).flatMap(({ cantidad, clienteIds, ultimo }) => {
      const data = clientDataFromReceiver(ultimo);

      return data === undefined ? [] : [{ cantidad, clienteIds, data, ultimo }];
    }),
  );

  if (receivers.length === 0) {
    return { kind: 'none' };
  }

  const clients = await ports.clients.list();
  const candidates = receivers
    .filter((receiver) => !isAlreadyClient(receiver, clients))
    .map(({ cantidad, data, ultimo }) => ({ cantidad, data, ultimo }));

  return candidates.length === 0 ? { kind: 'all-saved' } : { candidates, kind: 'found' };
}

/**
 * Los candidatos del exterior con el nombre de su país de la tabla de ARCA (en `extras`, como al agregar con el país
 * por nombre): así se ve y se guarda el nombre, no solo el código. Un país que no está en la tabla queda con el código.
 */
export function withCountryNames(
  candidates: readonly ClientCandidate[],
  countries: readonly ExportCountry[],
): ClientCandidate[] {
  return candidates.map((candidate) => {
    const { pais } = candidate.data;
    const name = isForeignData(candidate.data)
      ? countries.find((country) => country.code === pais)?.name.trim()
      : undefined;

    if (pais === undefined || !name) {
      return candidate;
    }

    const extras = extrasWithCountry(candidate.data.extras, { code: pais, name });

    return { ...candidate, data: { ...candidate.data, ...(extras === undefined ? {} : { extras }) } };
  });
}

/**
 * Lo de un candidato como lo escribiría quien agrega un cliente: lo que recibe `addClient`. El país va por su nombre si
 * se conoce (`withCountryNames`), así `addClient` guarda el nombre con el código; si no, por el código.
 */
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
    ...(data.pais === undefined ? {} : { paisDestino: clientCountryName(data) ?? String(data.pais) }),
  };
}

/** Una falla de la base de clientes que no se arregla sola: seguir con los demás fallaría igual. */
function isLastingBaseFailure(error: unknown): boolean {
  const reason = localDataReasonOf(error);

  return reason !== undefined && isLasting(reason);
}

/**
 * Guarda los elegidos, de a uno y con el mismo camino que "Agregar un cliente" (`addClient`: valida, no repite un
 * documento y completa desde el padrón lo que falta si `options.padron` lo permite). Lo que no se eligió no se toca.
 *
 * - Uno del exterior que ya está (guardado antes o en esta serie, `findSameForeignClient`) es `already-saved`.
 * - El padrón se consulta acá, antes de `addClient`, solo en producción y con un CUIT: si falla (ARCA, el certificado),
 *   queda en `padronFailure` y no se consulta más; los demás se guardan sin completar. Un CUIT que no figura es un
 *   aviso de ese cliente. En testing, `addClient` avisa que no se consulta (el mismo aviso para todos).
 * - Un error que es solo de ese (un dato inválido) es `failed` y sigue con el resto; una falla de la base que no se
 *   arregla sola corta la serie (`baseFailure`, el resto `skipped`), como `createClientSaver`.
 * - `isInterruption` (Ctrl+C) se relanza: no se guarda ese ni los que siguen.
 */
export async function addClientsFromVouchers(
  store: ClientStore,
  chosen: readonly ClientCandidate[],
  options: ClientsFromVouchersOptions,
): Promise<ClientsFromVouchersOutcome> {
  const isInterruption = options.isInterruption ?? (() => false);
  const results: ClientFromVoucherResult[] = [];
  const created: StoredClient[] = [];
  let baseFailure: unknown;
  let padronFailure: unknown;

  /** El padrón para este cliente, ya consultado: `addClient` reusa lo que trajo (o que no figura). */
  const padronFor = async (data: ClientData): Promise<ClientPadronOptions> => {
    const cuit = padronCuitOf(data);

    if (padronFailure !== undefined) {
      return { ...options.padron, enabled: false };
    }

    if (!options.padron.enabled || options.padron.environment !== 'produccion' || cuit === undefined) {
      return options.padron;
    }

    try {
      const taxpayer = await (await options.padron.gateway()).getTaxpayer(Number(cuit));

      return { ...options.padron, gateway: () => ({ getTaxpayer: async () => taxpayer }) };
    } catch (error) {
      if (isInterruption(error)) {
        throw error;
      }

      padronFailure = error;

      return { ...options.padron, enabled: false };
    }
  };

  for (const candidate of chosen) {
    if (baseFailure !== undefined) {
      results.push({ candidate, kind: 'skipped' });
      continue;
    }

    try {
      const same = isForeignData(candidate.data)
        ? (findSameForeignClient(created, candidate.data) ?? findSameForeignClient(await store.list(), candidate.data))
        : undefined;

      if (same !== undefined) {
        results.push({ candidate, client: same, kind: 'already-saved' });
        continue;
      }

      const padron = await padronFor(candidate.data);
      const { client, warnings } = await addClient(store, clientInputOf(candidate.data), { ...options, padron });

      created.push(client);
      results.push({ candidate, client, kind: 'created', warnings });
    } catch (error) {
      if (isInterruption(error)) {
        throw error;
      }

      if (isLastingBaseFailure(error)) {
        baseFailure = error;
      }

      results.push({ candidate, error, kind: 'failed' });
    }
  }

  return {
    ...(baseFailure === undefined ? {} : { baseFailure }),
    ...(padronFailure === undefined ? {} : { padronFailure }),
    results,
  };
}
