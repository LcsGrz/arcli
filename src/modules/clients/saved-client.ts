import { AppError } from '../../lib/errors/app-error';
import { documentTypeFromCode } from '../billing/arca-codes';
import type { ArcliEnvironment } from '../config/config.schemas';

import type { ClientData, StoredClient } from './client-store';

/**
 * Facturar a un cliente guardado (CLIENTES-1 PR 3): `--cliente <alias|documento|id>` o la clave `cliente` de
 * `--cargar`, en A, B, C y la E. Lo común a las dos familias: buscar los clientes de un comando antes de armar la
 * entrada (una vez por referencia, también en un lote) y el vínculo que queda en lo emitido.
 */

/** Lo que queda en lo emitido: el `clienteGuardado` del `--json` y el `cliente_id` de comprobantes.db. */
export interface SavedClientLink {
  readonly alias?: string;
  readonly id: string;
  /**
   * Solo al guardar el receptor (`--guardar-cliente`, CLIENTES-1 PR 5, diseño P3): `true` si se creó con esta emisión,
   * `false` si su documento ya estaba guardado. Con `--cliente` no está.
   */
  readonly nuevo?: boolean;
}

export function savedClientLink(client: StoredClient): SavedClientLink {
  return client.alias === undefined ? { id: client.id } : { alias: client.alias, id: client.id };
}

/**
 * `clienteGuardado` del `--json`: `alias` e `id` siempre (sin alias, `null`), como el `Cliente` de `arcli clientes`, y
 * `nuevo` solo al guardar el receptor (`--guardar-cliente`).
 */
export function serializeSavedClientLink(link: SavedClientLink): {
  readonly alias: string | null;
  readonly id: string;
  readonly nuevo?: boolean;
} {
  return {
    alias: link.alias ?? null,
    id: link.id,
    ...(link.nuevo === undefined ? {} : { nuevo: link.nuevo }),
  };
}

/** De dónde salió la referencia: `--cliente` (vale para todo el lote) o la clave `cliente` del comprobante. */
export interface SavedClientRef {
  readonly from: 'file' | 'flag';
  readonly ref: string;
}

/** `--cliente` gana a la clave `cliente` de cada comprobante, como todo flag frente al archivo (decidido el 4/12). */
export function writtenClientRef(layers: {
  readonly file: { readonly cliente?: string };
  readonly flags: { readonly cliente?: string };
}): SavedClientRef | undefined {
  const [flag, file] = [layers.flags.cliente?.trim(), layers.file.cliente?.trim()];

  return flag ? { from: 'flag', ref: flag } : file ? { from: 'file', ref: file } : undefined;
}

/** El documento argentino del cliente como lo escriben los flags (`cuit`, `cuil`, `dni`); sin documento, nada. */
export function clientDocumentType(client: Pick<ClientData, 'tipoDocumento'>): 'cuil' | 'cuit' | 'dni' | undefined {
  const type = client.tipoDocumento === undefined ? undefined : documentTypeFromCode(client.tipoDocumento);

  return type === 'cuit' || type === 'cuil' || type === 'dni' ? type : undefined;
}

/** Un cliente del exterior: tiene país y no tiene documento argentino. */
export function isForeignClient(client: Pick<ClientData, 'numeroDocumento' | 'pais'>): boolean {
  return client.pais !== undefined && client.numeroDocumento === undefined;
}

/**
 * Los clientes de un comando, por la referencia tal cual se escribió. Un cliente que no está queda como su error
 * (`CLIENT_NOT_FOUND`, con los parecidos): en un lote es el error de ese comprobante. Cualquier otro error (la base que
 * no se puede leer) corta: no es de un comprobante.
 */
export type SavedClientsByRef = ReadonlyMap<string, AppError | StoredClient>;

/**
 * Busca cada referencia una vez, en orden, con `find` (el `findClient` de los casos de uso, que da los parecidos). Las
 * vacías no se buscan.
 */
export async function lookupSavedClients(
  refs: ReadonlyArray<string | undefined>,
  find: (ref: string) => Promise<StoredClient>,
): Promise<SavedClientsByRef> {
  const found = new Map<string, AppError | StoredClient>();

  for (const ref of refs) {
    if (ref === undefined || ref.trim() === '' || found.has(ref)) {
      continue;
    }

    try {
      found.set(ref, await find(ref));
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'CLIENT_NOT_FOUND') {
        throw error;
      }

      found.set(ref, error);
    }
  }

  return found;
}

/**
 * Si se puede completar desde el padrón lo que el cliente no tiene (la condición, o una que no sirve para la letra):
 * solo en producción y con `consultarPadron`. En testing nunca: la base de clientes es una para los dos entornos y el
 * padrón de testing es de prueba.
 */
export function canCompleteSavedClientFromPadron(environment: ArcliEnvironment, lookupEnabled: boolean): boolean {
  return environment === 'produccion' && lookupEnabled;
}

/** Lo que se buscó para un comando, con lo que hace falta para decidir el padrón. */
export interface SavedClients {
  readonly byRef: SavedClientsByRef;
  /** `canCompleteSavedClientFromPadron`. */
  readonly padron: boolean;
}

/** El cliente de una referencia ya buscada; el que no está, su error. Una que no se buscó es un error de quien llama. */
export function savedClientOf(clients: SavedClients | undefined, ref: string): StoredClient {
  const found = clients?.byRef.get(ref);

  if (found === undefined) {
    throw new Error(`El cliente "${ref}" no se buscó antes de armar la entrada (lookupSavedClients).`);
  }

  if (found instanceof AppError) {
    throw found;
  }

  return found;
}
