import { AppError } from '../../lib/errors/app-error';
import { documentTypeFromCode, ivaConditionFromCode } from '../billing/arca-codes';
import type { ExportCountry } from '../export/export.types';
import type { Taxpayer } from '../padron/padron';
import { newestVoucherFirst, RECEIVER_DOCUMENT_TYPES } from '../vouchers/voucher-receivers';
import { isLasting } from '../vouchers/voucher-record-saving';
import type { ReceiverVoucher, VoucherRecordStore } from '../vouchers/voucher-record-store';

import { addClient, type ClientWriteOptions } from './client-actions';
import { clientCountryName, extrasWithCountry, findSameForeignClient } from './client-country';
import { clientAlreadyExistsError } from './client-errors';
import { type ClientInput, parseClientInput } from './client-input';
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
 * Qué pasó con el padrón para un cliente creado: `completed` (se consultó y completó lo que faltaba), `not-found` (el
 * CUIT no figura: se guardó con los datos de su comprobante) o, sin la clave, no se consultó (sin CUIT, apagado, en
 * testing o después de una falla general).
 */
type ClientPadronLookup = 'completed' | 'not-found';

/**
 * Qué pasó con cada elegido, en el orden en que se eligieron:
 *
 * - `created`, con lo que pasó con el padrón;
 * - `already-saved`: del exterior, ya hay un cliente que es el mismo (`findSameForeignClient`, en los dos sentidos),
 *   guardado antes o en esta misma serie; no se crea otro;
 * - `failed`, con el error (un dato que la agenda no acepta, el documento ya guardado, la base);
 * - `skipped`: no se intentó, porque antes falló la base de clientes de una forma que no se arregla sola.
 */
export type ClientFromVoucherResult =
  | {
      readonly candidate: ClientCandidate;
      readonly client: StoredClient;
      readonly kind: 'created';
      readonly padron?: ClientPadronLookup;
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
   * El corte (Ctrl+C mientras se esperaba a ARCA): `results` trae lo que se hizo hasta ahí (lo guardado queda
   * guardado); ese elegido y los que siguen no están.
   */
  readonly interrupted?: unknown;
  /**
   * La falla del padrón que lo apagó (ARCA que no responde dos veces seguidas, sin certificado, el servicio sin
   * autorizar): desde ahí no se consultó más y los que siguen se guardaron con los datos de su comprobante.
   */
  readonly padronFailure?: unknown;
  /** En testing, con el padrón prendido y algún CUIT: no se consultó (sus datos son de prueba). */
  readonly padronInTesting?: boolean;
  readonly results: readonly ClientFromVoucherResult[];
}

/** Cómo se guardan los elegidos: como `addClient`, y qué error corta la serie entera. */
export interface ClientsFromVouchersOptions extends ClientWriteOptions {
  /** Un error que no es una falla sino un corte (Ctrl+C mientras se consulta ARCA): termina la serie ahí. */
  readonly isInterruption?: (error: unknown) => boolean;
}

/** Los documentos que acepta la base de clientes (`RECEIVER_DOCUMENT_TYPES`), con el dato de `ClientInput` de cada uno. */
type ClientDocumentField = 'cuil' | 'cuit' | 'dni';

function documentFieldOf(tipo: number | undefined): ClientDocumentField | undefined {
  if (tipo === undefined || !RECEIVER_DOCUMENT_TYPES.includes(tipo)) {
    return undefined;
  }

  const type = documentTypeFromCode(tipo);

  return type === 'cuit' || type === 'cuil' || type === 'dni' ? type : undefined;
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

const isForeignData = (data: ClientData) => data.numeroDocumento === undefined && data.pais !== undefined;

/** Si dos del exterior son el mismo cliente: `findSameForeignClient` en cualquiera de los dos sentidos. */
function sameForeign(a: ClientData, b: ClientData): boolean {
  return findSameForeignClient([a], b) !== undefined || findSameForeignClient([b], a) !== undefined;
}

/** El cliente del exterior que es este receptor, mirando en los dos sentidos (como al juntar los receptores). */
function findSameForeign<C extends ClientData>(clients: readonly C[], data: ClientData): C | undefined {
  return clients.find((client) => isForeignData(client) && sameForeign(client, data));
}

/**
 * Si el receptor ya es un cliente vigente: el mismo número de documento (sea CUIT, CUIL o DNI, como en clientes.db);
 * del exterior, el mismo en cualquiera de los dos sentidos (`findSameForeign`); o, cualquiera, uno al que se le
 * facturó con `--cliente` (un cliente que después se editó sigue siendo el mismo; uno eliminado ya no está).
 */
function isAlreadyClient(receiver: Receiver, clients: readonly StoredClient[]): boolean {
  if (receiver.clienteIds.some((id) => clients.some((client) => client.id === id))) {
    return true;
  }

  if (receiver.data.numeroDocumento !== undefined) {
    return clients.some((client) => client.numeroDocumento === receiver.data.numeroDocumento);
  }

  return findSameForeign(clients, receiver.data) !== undefined;
}

/**
 * Junta los receptores del exterior que son el mismo cliente según `findSameForeignClient` (sin tildes ni mayúsculas,
 * sin espacios de más, y uno sin CUIT del país con uno que lo tiene), que la base agrupa por separado. Uno entra en un
 * grupo solo si es el mismo que cada uno de sus miembros: "Globex" sin CUIT del país puede ser el de CUIT 1 o el de
 * CUIT 2, pero esos dos nunca van juntos (queda con el primero con que coincide). Del grupo, suma los comprobantes y
 * se queda con los datos del último; después vuelve a ordenar, como `listReceivers`.
 */
function mergeSameForeign(receivers: readonly Receiver[]): Receiver[] {
  const groups: Array<{ members: ClientData[]; receiver: Receiver }> = [];

  for (const receiver of receivers) {
    const group = isForeignData(receiver.data)
      ? groups.find(({ members }) =>
          members.every((member) => isForeignData(member) && sameForeign(member, receiver.data)),
        )
      : undefined;

    if (group === undefined) {
      groups.push({ members: [receiver.data], receiver });
      continue;
    }

    const other = group.receiver;
    const newer = newestVoucherFirst(other.ultimo, receiver.ultimo) <= 0 ? other : receiver;

    group.members.push(receiver.data);
    group.receiver = {
      cantidad: other.cantidad + receiver.cantidad,
      clienteIds: [...new Set([...other.clienteIds, ...receiver.clienteIds])],
      data: newer.data,
      ultimo: newer.ultimo,
    };
  }

  return groups
    .map(({ receiver }) => receiver)
    .toSorted((a, b) => b.cantidad - a.cantidad || newestVoucherFirst(a.ultimo, b.ultimo));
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

/** Lo de un candidato como lo escribiría quien agrega un cliente: lo que recibe `addClient`. El país, por su código. */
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

/** Una falla de la base de clientes que no se arregla sola: seguir con los demás fallaría igual. */
function isLastingBaseFailure(error: unknown): boolean {
  const reason = localDataReasonOf(error);

  return reason !== undefined && isLasting(reason);
}

/**
 * Una falla del padrón que no depende del CUIT: el servicio sin autorizar, la config o el certificado. Las demás (ARCA
 * que no responde) se reintentan una vez.
 */
function isGeneralPadronFailure(error: unknown): boolean {
  return (
    error instanceof AppError &&
    (error.code === 'PADRON_SERVICE_NOT_AUTHORIZED' ||
      error.code === 'CONFIGURATION_ERROR' ||
      error.code.startsWith('CERTIFICATE_'))
  );
}

/** Lo que dijo el padrón de un CUIT: lo que trae, que no figura, o que no se consultó (`off`). */
type PadronAnswer = { readonly kind: 'found'; readonly taxpayer: Taxpayer } | { readonly kind: 'not-found' | 'off' };

/**
 * Guarda los elegidos, de a uno y con el mismo camino que "Agregar un cliente" (`addClient`: valida, no repite un
 * documento y completa desde el padrón lo que falta). Lo que no se eligió no se toca.
 *
 * - Antes de la red, cada uno se valida y se busca por su documento, como "Agregar un cliente": uno inválido o ya
 *   guardado es `failed` sin consultar el padrón. Uno del exterior que ya está (guardado antes o en esta serie, en los
 *   dos sentidos de `findSameForeignClient`) es `already-saved`.
 * - El padrón se consulta acá, solo en producción, con `padron.enabled` y un CUIT. Un CUIT que no figura es
 *   `not-found` de ese cliente. Una falla que no depende del CUIT (`isGeneralPadronFailure`), o la misma consulta que
 *   falla dos veces seguidas, lo apaga: queda en `padronFailure` y los demás se guardan sin consultarlo. En testing no
 *   se consulta (`padronInTesting`).
 * - Un error que es solo de ese es `failed` y sigue con el resto; una falla de la base que no se arregla sola corta la
 *   serie (`baseFailure`, el resto `skipped`), como `createClientSaver`.
 * - `isInterruption` (Ctrl+C) termina la serie ahí: vuelve con lo hecho hasta entonces en `interrupted`.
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
  let padronInTesting = false;
  const outcome = (interrupted?: unknown): ClientsFromVouchersOutcome => ({
    ...(baseFailure === undefined ? {} : { baseFailure }),
    ...(interrupted === undefined ? {} : { interrupted }),
    ...(padronFailure === undefined ? {} : { padronFailure }),
    ...(padronInTesting ? { padronInTesting } : {}),
    results,
  });

  const askPadron = async (cuit: string): Promise<PadronAnswer> => {
    for (let attempt = 1; padronFailure === undefined; attempt += 1) {
      try {
        const taxpayer = await (await options.padron.gateway()).getTaxpayer(Number(cuit));

        return taxpayer ? { kind: 'found', taxpayer } : { kind: 'not-found' };
      } catch (error) {
        if (isInterruption(error)) {
          throw error;
        }

        if (isGeneralPadronFailure(error) || attempt >= 2) {
          padronFailure = error;
        }
      }
    }

    return { kind: 'off' };
  };

  const padronFor = async (data: ClientData): Promise<PadronAnswer> => {
    const cuit = padronCuitOf(data);

    if (!options.padron.enabled || cuit === undefined) {
      return { kind: 'off' };
    }

    if (options.padron.environment !== 'produccion') {
      padronInTesting = true;

      return { kind: 'off' };
    }

    return askPadron(cuit);
  };

  for (const candidate of chosen) {
    if (baseFailure !== undefined) {
      results.push({ candidate, kind: 'skipped' });
      continue;
    }

    try {
      const { data } = candidate;
      const same = isForeignData(data)
        ? (findSameForeign(created, data) ?? findSameForeign(await store.list(), data))
        : undefined;

      if (same !== undefined) {
        results.push({ candidate, client: same, kind: 'already-saved' });
        continue;
      }

      const input = clientInputOf(data);

      // Como "Agregar un cliente": el documento se valida y se busca antes de consultar el padrón.
      parseClientInput(input);

      if (data.numeroDocumento !== undefined && (await store.findByDocument(data.numeroDocumento))) {
        throw clientAlreadyExistsError('documento');
      }

      const answer = await padronFor(data);
      const padron: ClientPadronOptions =
        answer.kind === 'found'
          ? { ...options.padron, gateway: () => ({ getTaxpayer: async () => answer.taxpayer }) }
          : { ...options.padron, enabled: false };
      const { client } = await addClient(store, input, {
        ...options,
        ...(clientCountryName(data) === undefined ? {} : { extras: data.extras }),
        padron,
      });

      created.push(client);
      results.push({
        candidate,
        client,
        kind: 'created',
        ...(answer.kind === 'found' ? { padron: 'completed' as const } : {}),
        ...(answer.kind === 'not-found' ? { padron: 'not-found' as const } : {}),
      });
    } catch (error) {
      if (isInterruption(error)) {
        return outcome(error);
      }

      if (isLastingBaseFailure(error)) {
        baseFailure = error;
      }

      results.push({ candidate, error, kind: 'failed' });
    }
  }

  return outcome();
}
