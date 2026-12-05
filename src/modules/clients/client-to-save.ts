import { AppError, InputValidationError } from '../../lib/errors/app-error';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import { clientDisplayName, normalizeClientAlias } from './client-rules';
import type { ClientData, ClientStore, StoredClient } from './client-store';
import { type SavedClientLink, savedClientLink } from './saved-client';

/**
 * Guardar el receptor como cliente después de emitir (CLIENTES-1 PR 5, docs/backlog/diseno-clientes-1-5.md): lo común
 * a A, B, C (con FCE, recibos y notas por período) y la E, y al flag, `--cargar` y el asistente. Reglas propias de
 * ARCLI, no de ARCA: solo se guarda lo que ARCA autorizó (con CAE) y nunca cambia la emisión.
 */

/** De dónde salió el pedido: `--guardar-cliente [alias]` (vale para todo el lote) o la clave `guardarCliente`. */
export type SaveClientSource = 'file' | 'flag';

/** Lo que pidió quien emite: guardar el receptor, con alias (ya normalizado) o sin. */
export interface SaveClientRequest {
  readonly alias?: string;
}

/** El pedido con de dónde salió, para nombrarlo en los errores. */
export interface SourcedSaveClientRequest extends SaveClientRequest {
  readonly from: SaveClientSource;
}

/** Cómo se nombra cada origen en los mensajes. */
export const SAVE_CLIENT_NAMES: Readonly<Record<SaveClientSource, string>> = {
  file: 'la clave `guardarCliente` de `--cargar`',
  flag: '`--guardar-cliente`',
};

/** El valor tal cual: `true` (sin alias), el alias, o `false`/nada (no se guarda). */
type RawSaveClient = boolean | string | undefined;

/**
 * El pedido de un comprobante: el flag gana a la clave del archivo, como todo flag (diseño P4). El alias, con las
 * reglas de `clientes agregar` (`normalizeClientAlias`): uno inválido es `INPUT_VALIDATION_ERROR`.
 */
export function resolveSaveClientRequest(written: {
  readonly file?: RawSaveClient;
  readonly flag?: RawSaveClient;
}): SourcedSaveClientRequest | undefined {
  const from: SaveClientSource | undefined =
    written.flag !== undefined && written.flag !== false
      ? 'flag'
      : written.file !== undefined && written.file !== false
        ? 'file'
        : undefined;

  if (from === undefined) {
    return undefined;
  }

  const raw = from === 'flag' ? written.flag : written.file;

  if (raw === true) {
    return { from };
  }

  const alias = normalizeClientAlias(String(raw));

  if (!alias.ok) {
    throw new InputValidationError(
      `El alias de ${SAVE_CLIENT_NAMES[from]} ${alias.reason}.`,
      { campo: 'guardarCliente' },
      from === 'flag'
        ? 'Usá un nombre corto para reconocerlo, como `--guardar-cliente=acme`, o `--guardar-cliente` sin alias.'
        : 'Usá un nombre corto para reconocerlo, como "acme", o `true` sin alias.',
    );
  }

  return { alias: alias.value, from };
}

/**
 * Si el comando pide guardar algún receptor: `--guardar-cliente` o la clave `guardarCliente` en algún comprobante de
 * `--cargar` (sin validar todavía: una clave que no es texto ni sí/no la informa la validación de cada uno).
 */
export function isSaveClientRequested(flag: RawSaveClient, source: unknown): boolean {
  if (flag !== undefined && flag !== false) {
    return true;
  }

  const items: readonly unknown[] = Array.isArray(source) ? source : source === undefined ? [] : [source];

  return items.some((item) => {
    const value = (item as { readonly guardarCliente?: unknown } | null)?.guardarCliente;

    return value === true || typeof value === 'string';
  });
}

/**
 * Lo que no se puede guardar, antes de ARCA: con un cliente guardado (`--cliente`, ya es uno) o en una nota sobre un
 * asociado (el receptor sale del asociado, como `--cliente`).
 */
export function assertSaveClientApplies(
  request: SourcedSaveClientRequest,
  context: { readonly hasAssociatedVoucher: boolean; readonly savedClient: boolean },
): void {
  const name = SAVE_CLIENT_NAMES[request.from];

  if (context.savedClient) {
    throw new InputValidationError(
      `${capitalize(name)} y \`--cliente\` juntos no: el cliente de \`--cliente\` ya está guardado.`,
      { campo: 'guardarCliente' },
      'Dejá `--cliente` para facturarle al guardado, o sacalo y escribí el receptor para guardarlo.',
    );
  }

  if (context.hasAssociatedVoucher) {
    throw new InputValidationError(
      `Una nota sobre un comprobante asociado va al receptor del asociado: no lleva ${name}.`,
      { campo: 'guardarCliente' },
      'Sacá el pedido de guardar el cliente, o emitila por período.',
    );
  }
}

/** Consumidor final sin documento: no hay a quién guardar. */
export function consumerWithoutDocumentError(request: SourcedSaveClientRequest): InputValidationError {
  return new InputValidationError(
    `Un consumidor final sin documento no se puede guardar como cliente: ${SAVE_CLIENT_NAMES[request.from]} necesita un receptor con CUIT, CUIL o DNI.`,
    { campo: 'guardarCliente' },
    'Pasá el documento del receptor (`--cuit`, `--cuil` o `--dni`), o sacá el pedido de guardar el cliente.',
  );
}

/**
 * Antes de ARCA: el alias pedido no puede ser de otro cliente. Si el documento ya está guardado no hace falta mirarlo:
 * no se crea nada (P1). Sin la lista (quien llama no la buscó), se mira al guardar.
 */
export function assertSaveClientAliasFree(
  request: SourcedSaveClientRequest,
  existing: readonly StoredClient[] | undefined,
  numeroDocumento: string | undefined,
): void {
  if (request.alias === undefined || existing === undefined) {
    return;
  }

  if (numeroDocumento !== undefined && existing.some((client) => client.numeroDocumento === numeroDocumento)) {
    return;
  }

  const owner = existing.find((client) => client.alias === request.alias);

  if (owner) {
    throw new InputValidationError(
      `El alias "${request.alias}" de ${SAVE_CLIENT_NAMES[request.from]} ya es de otro cliente (${clientDisplayName(owner)}).`,
      { campo: 'guardarCliente' },
      'Usá otro alias, o `--guardar-cliente` sin alias.',
    );
  }
}

/**
 * Qué pasó al guardar el receptor después del CAE. Nunca un error que corte: `failed` se avisa.
 *
 * @internal Exportado para los tests y para el asistente (`EmittedClientSave.result`).
 */
export type ClientSaveResult =
  | { readonly client: StoredClient; readonly kind: 'already-saved' }
  | { readonly client: StoredClient; readonly kind: 'created' }
  | { readonly error: unknown; readonly kind: 'failed' };

/**
 * Guarda el receptor como cliente: si su documento ya está guardado, no lo toca y devuelve ese (P1); si no, lo crea.
 * Nunca tira: un error (la base tomada, un alias que otro ARCLI tomó en el medio) vuelve como `failed`.
 *
 * @internal Exportado para los tests: se usa por `createClientSaver` y `saveEmittedClient`.
 */
export async function saveReceiverAsClient(
  store: Partial<Pick<ClientStore, 'create' | 'findByDocument'>> | undefined,
  data: ClientData,
): Promise<ClientSaveResult> {
  if (!store?.create || !store.findByDocument) {
    return { error: new Error('No hay base de clientes para guardar el cliente.'), kind: 'failed' };
  }

  try {
    const saved = data.numeroDocumento === undefined ? undefined : await store.findByDocument(data.numeroDocumento);

    if (saved) {
      return { client: saved, kind: 'already-saved' };
    }

    return { client: await store.create(data), kind: 'created' };
  } catch (error) {
    // Otro ARCLI lo guardó entre la búsqueda y el guardado: es el mismo caso que ya estaba.
    if (isDocumentTaken(error) && data.numeroDocumento !== undefined) {
      const saved = await store.findByDocument(data.numeroDocumento).catch(() => undefined);

      if (saved) {
        return { client: saved, kind: 'already-saved' };
      }
    }

    return { error: error ?? new Error('No se pudo guardar el cliente.'), kind: 'failed' };
  }
}

function isDocumentTaken(error: unknown): boolean {
  return (
    error instanceof AppError &&
    error.code === 'CLIENT_ALREADY_EXISTS' &&
    (error.details as { readonly campo?: unknown } | undefined)?.campo === 'documento'
  );
}

/** El vínculo de lo emitido con el cliente guardado: el `clienteGuardado` del `--json`, con `nuevo` (diseño P3). */
function savedClientLinkOf(result: ClientSaveResult): SavedClientLink | undefined {
  return result.kind === 'failed' ? undefined : { ...savedClientLink(result.client), nuevo: result.kind === 'created' };
}

/**
 * El cliente cuyo último uso se anota después del CAE: el de `--cliente` o el recién guardado. Uno cuyo documento ya
 * estaba guardado (`nuevo: false`, P1) queda vinculado pero no se toca.
 */
export function clientToTouch(link: SavedClientLink | undefined): SavedClientLink | undefined {
  return link?.nuevo === false ? undefined : link;
}

/** Lo que se avisa después de guardar (en stderr, nunca en el `--json`): el que ya estaba o el que no se pudo. */
export type ClientSaveNotice =
  /** `name`: su alias o, sin él, cómo se lo nombra; `ref`: con qué se lo escribe en `clientes editar`. */
  | { readonly kind: 'already-saved'; readonly name: string; readonly ref: string }
  | { readonly error: unknown; readonly kind: 'failed' };

/**
 * Guarda los receptores de una emisión (uno o un lote), de a uno. Un receptor repetido en el lote se guarda una vez:
 * los siguientes quedan vinculados al mismo, con `nuevo: false` y sin aviso (no estaba guardado antes de esta corrida).
 */
export function createClientSaver(store: Partial<Pick<ClientStore, 'create' | 'findByDocument'>> | undefined): (
  data: ClientData,
) => Promise<{
  readonly link?: SavedClientLink;
  readonly notice?: ClientSaveNotice;
}> {
  const createdNow = new Set<string>();

  return async (data) => {
    const result = await saveReceiverAsClient(store, data);

    if (result.kind === 'failed') {
      return { notice: { error: result.error, kind: 'failed' } };
    }

    const link = savedClientLinkOf(result);

    if (result.kind === 'created') {
      createdNow.add(result.client.id);

      return { link };
    }

    return createdNow.has(result.client.id) ? { link } : { link, notice: alreadySavedNotice(result.client) };
  };
}

/** El aviso de un documento que ya estaba guardado (P1). */
export function alreadySavedNotice(client: StoredClient): ClientSaveNotice {
  return {
    kind: 'already-saved',
    name: client.alias ?? clientDisplayName(client),
    ref: client.alias ?? client.numeroDocumento ?? client.id,
  };
}

/**
 * Lo que hace falta saber de la base antes de ofrecer guardar el receptor en el asistente: si su documento ya está
 * guardado o si la base no se puede leer (entonces no se ofrece). Nunca tira. Sin documento (la E), solo si se puede
 * leer.
 *
 * @internal Hasta que el asistente lo llame (CLIENTES-1 PR 5, parte de `interfaz`): entonces se saca la marca.
 */
export type ClientOfferLookup =
  { readonly kind: 'read'; readonly saved?: StoredClient } | { readonly kind: 'unreadable' };

/** @internal Hasta que el asistente lo llame (CLIENTES-1 PR 5, parte de `interfaz`): entonces se saca la marca. */
export async function lookupClientToOffer(
  store: Pick<ClientStore, 'findByDocument' | 'list'>,
  data: Pick<ClientData, 'numeroDocumento'>,
): Promise<ClientOfferLookup> {
  try {
    if (data.numeroDocumento === undefined) {
      await store.list();

      return { kind: 'read' };
    }

    const saved = await store.findByDocument(data.numeroDocumento);

    return saved ? { kind: 'read', saved } : { kind: 'read' };
  } catch {
    return { kind: 'unreadable' };
  }
}

/** Lo que pasó al guardar desde el asistente: el guardado y, si lo hubo, el vínculo o el último uso que fallaron. */
export interface EmittedClientSave {
  /** No se pudo vincular el comprobante ya guardado (`linkClient`): el cliente quedó guardado igual. */
  readonly linkFailed?: unknown;
  readonly result: ClientSaveResult;
  /** No se pudo anotar el último uso: el cliente quedó guardado igual. */
  readonly useFailed?: unknown;
}

/**
 * "Sí, guardarlo" del asistente (CLIENTES-1 PR 5, criterio 12): guarda el receptor de lo emitido (`data`, con el alias
 * y el nombre que se eligieron) y vincula a posteriori el comprobante, que ya se guardó antes del PDF (`cliente_id`
 * por su CAE), con el último uso. Si el documento ya estaba (otro ARCLI lo guardó en el medio), vincula sin tocarlo.
 * Nunca tira: lo que falla vuelve para avisarlo, y nunca cambia lo emitido. Sin base de comprobantes, no vincula.
 *
 * @internal Hasta que el asistente lo llame (CLIENTES-1 PR 5, parte de `interfaz`): entonces se saca la marca.
 */
export async function saveEmittedClient(
  ports: {
    readonly clients: Partial<Pick<ClientStore, 'create' | 'findByDocument'>> & Pick<ClientStore, 'touch'>;
    readonly vouchers?: Pick<VoucherRecordStore, 'linkClient'>;
  },
  data: ClientData,
  cae: string,
): Promise<EmittedClientSave> {
  const result = await saveReceiverAsClient(ports.clients, data);

  if (result.kind === 'failed') {
    return { result };
  }

  const linkFailed = await attempt(() => ports.vouchers?.linkClient(cae, result.client.id));
  const useFailed = result.kind === 'created' ? await attempt(() => ports.clients.touch(result.client.id)) : undefined;

  return {
    result,
    ...(linkFailed === undefined ? {} : { linkFailed }),
    ...(useFailed === undefined ? {} : { useFailed }),
  };
}

/** El error de `run`, o nada si salió bien. */
async function attempt(run: () => Promise<unknown> | undefined): Promise<unknown> {
  try {
    await run();

    return undefined;
  } catch (error) {
    return error ?? new Error('No se pudo completar.');
  }
}

function capitalize(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}
