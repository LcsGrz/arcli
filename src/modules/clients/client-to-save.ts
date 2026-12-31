import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { upperFirst } from '../../lib/text/title-case';
import { LocalDataError } from '../local-data/local-data-error';
import { isLasting, type LocalSaveReport } from '../vouchers/voucher-record-saving';
import type { SaveSideEffects, VoucherRecordStore } from '../vouchers/voucher-record-store';

import { findSameForeignClient } from './client-country';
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
 * `--guardar-cliente [alias]` como lo lee `pickSwitchOrString`: `true` sin alias o el alias. Un flag no puede valer
 * `false`: eso es solo la clave `guardarCliente` de `--cargar`.
 */
export type SaveClientFlag = string | true;

/**
 * El pedido de un comprobante: el flag gana a la clave del archivo, como todo flag (diseño P4), salvo `false` en el
 * comprobante, que lo excluye aunque esté el flag (decidido el 5/12). El alias, con las reglas de `clientes agregar`
 * (`normalizeClientAlias`): uno inválido es `INPUT_VALIDATION_ERROR`.
 */
export function resolveSaveClientRequest(written: {
  readonly file?: RawSaveClient;
  readonly flag?: SaveClientFlag;
}): SourcedSaveClientRequest | undefined {
  if (written.file === false) {
    return undefined;
  }

  const from: SaveClientSource | undefined =
    written.flag !== undefined ? 'flag' : written.file !== undefined ? 'file' : undefined;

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
export function isSaveClientRequested(flag: SaveClientFlag | undefined, source: unknown): boolean {
  if (flag !== undefined) {
    return true;
  }

  const items: readonly unknown[] = Array.isArray(source) ? source : source === undefined ? [] : [source];

  return items.some((item) => {
    const value = (item as { readonly guardarCliente?: unknown } | null)?.guardarCliente;

    return value === true || typeof value === 'string';
  });
}

/** Guardar el receptor junto con un cliente guardado: ya es uno. */
function withSavedClientError(from: SaveClientSource): InputValidationError {
  return new InputValidationError(
    `${upperFirst(SAVE_CLIENT_NAMES[from])} y \`--cliente\` juntos no: el cliente de \`--cliente\` ya está guardado.`,
    { campo: 'guardarCliente' },
    'Dejá `--cliente` para facturarle al guardado, o sacalo y escribí el receptor para guardarlo.',
  );
}

/**
 * Antes de buscar el cliente (H3): `--cliente` (o la clave `cliente`) y el pedido de guardar el receptor son un error
 * de entrada, esté o no ese cliente guardado. Sin los dos, nada.
 */
export function assertNotWithSavedClient(written: {
  readonly cliente?: string;
  readonly guardarCliente?: RawSaveClient;
  readonly from: SaveClientSource;
}): void {
  const saving = written.guardarCliente !== undefined && written.guardarCliente !== false;

  if (saving && written.cliente?.trim()) {
    throw withSavedClientError(written.from);
  }
}

/**
 * Lo que no se puede guardar, antes de ARCA: con un cliente guardado (`--cliente`, ya es uno) o en una nota sobre un
 * asociado (el receptor sale del asociado, como `--cliente`).
 */
export function assertSaveClientApplies(
  request: SourcedSaveClientRequest,
  context: { readonly hasAssociatedVoucher: boolean; readonly savedClient: boolean },
): void {
  if (context.savedClient) {
    throw withSavedClientError(request.from);
  }

  if (context.hasAssociatedVoucher) {
    throw new InputValidationError(
      `Una nota sobre un comprobante asociado va al receptor del asociado: no lleva ${SAVE_CLIENT_NAMES[request.from]}.`,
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
 * Por qué un comprobante de un lote con `--guardar-cliente` (sin alias) no guarda su receptor (decidido el 5/12): se
 * saltea y se avisa, sin cortar el lote. Va en la entrada y en el resultado. Uno con pasaporte se saltea siempre, en
 * un lote o no: ARCLI 2.9.0 y anteriores leen un cliente con otro documento como si no tuviera. Su asistente le
 * facturaría como consumidor final sin identificar, y su `--cliente` da un error que no nombra el pasaporte.
 */
export type SaveClientSkipReason = 'asociado' | 'cliente' | 'consumidor-final' | 'pasaporte';

/**
 * Antes de ARCA: el alias pedido no puede ser de otro cliente. Si el receptor ya está guardado (`same`) no hace falta
 * mirarlo: no se crea nada (P1). Sin la lista (quien llama no la buscó), se mira al guardar.
 */
export function assertSaveClientAliasFree(
  request: SourcedSaveClientRequest,
  existing: readonly StoredClient[] | undefined,
  same: StoredClient | undefined,
): void {
  if (request.alias === undefined || existing === undefined || same !== undefined) {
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
 * Qué pasó al guardar el receptor después del CAE. Nunca un error que corte:
 *
 * - `created`, `already-saved`: el cliente nuevo, o el que ya era este receptor (P1: no se cambian sus datos, salvo el
 *   CUIT del país o el ID impositivo de uno del exterior que no lo tenía: `countryCuitAdded`, decidido el 17/12, y
 *   `taxIdAdded`, el 20/12);
 * - `failed`: no se pudo (también si se dejó de esperar a la base, con Ctrl+C);
 * - `skipped`: no se intentó, porque en esta corrida la base ya falló de una forma que no se arregla sola (H6);
 * - `voucher-not-saved`: el comprobante no quedó guardado en esta computadora (falló, CAEA, sin base): sin dónde
 *   vincularlo, no se crea el cliente.
 *
 * @internal Exportado para los tests: se lee por `EmittedClientSave.result`.
 */
export type ClientSaveResult =
  | {
      readonly client: StoredClient;
      readonly countryCuitAdded?: true;
      readonly kind: 'already-saved';
      readonly taxIdAdded?: true;
    }
  | { readonly client: StoredClient; readonly kind: 'created' }
  | { readonly error: unknown; readonly kind: 'failed' }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'voucher-not-saved' };

/** Lo que contestó `linkClient`: si quedó vinculado y lo que pasó además en la base (la copia, la base repuesta). */
type ClientLinkReport = SaveSideEffects & { readonly linked: boolean };

/** Lo que pasó al guardar el receptor de un comprobante, con su vínculo y su último uso. */
export interface EmittedClientSave {
  /** Lo que contestó la base de comprobantes al vincular, si se pudo preguntar. */
  readonly link?: ClientLinkReport;
  /** No se pudo vincular el comprobante (`linkClient` falló): el cliente quedó guardado igual. */
  readonly linkFailed?: unknown;
  /** En un lote, el receptor se guardó con un comprobante anterior de la misma corrida: no se avisa P1. */
  readonly repeated?: boolean;
  readonly result: ClientSaveResult;
  /** No se pudo anotar el último uso: el cliente quedó guardado igual. */
  readonly useFailed?: unknown;
}

/** Lo que usa el guardado: la base de clientes y, para vincular, la de comprobantes. */
export interface ClientSavePorts {
  readonly clients?: Partial<Pick<ClientStore, 'create' | 'findByDocument' | 'list' | 'touch' | 'update'>>;
  readonly vouchers?: Pick<VoucherRecordStore, 'linkClient'>;
}

/**
 * Guarda el receptor como cliente: si ya está guardado (por documento o, del exterior, `findSameForeignClient`), no lo
 * toca y devuelve ese (P1), salvo que sea del exterior sin CUIT del país o sin ID impositivo y el receptor lo traiga: se
 * le suma (`completeCountryCuit`). Si no está, lo crea. Nunca tira: un error (la base tomada, un alias que otro ARCLI tomó en el
 * medio) vuelve como `failed`.
 *
 * @internal Exportado para los tests: lo usa `createClientSaver`.
 */
export async function saveReceiverAsClient(
  store: ClientSavePorts['clients'],
  data: ClientData,
  /** Se mira justo antes de crearlo: si dice que se dejó de esperar, no se crea (`failed`). */
  stopped: () => boolean = () => false,
): Promise<ClientSaveResult> {
  if (!store?.create || !store.findByDocument) {
    return { error: new Error('No hay base de clientes para guardar el cliente.'), kind: 'failed' };
  }

  const findSaved = async (): Promise<StoredClient | undefined> => {
    if (data.numeroDocumento !== undefined) {
      return store.findByDocument?.(data.numeroDocumento);
    }

    return store.list && data.pais !== undefined ? findSameForeignClient(await store.list(), data) : undefined;
  };

  try {
    const saved = await findSaved();

    if (saved) {
      return await completeCountryCuit(store, saved, data);
    }

    if (stopped()) {
      return INTERRUPTED.result;
    }

    return { client: await store.create(data), kind: 'created' };
  } catch (error) {
    // Otro ARCLI lo guardó entre la búsqueda y el guardado: es el mismo caso que ya estaba.
    if (isDocumentTaken(error)) {
      const saved = await findSaved().catch(() => undefined);

      if (saved) {
        return { client: saved, kind: 'already-saved' };
      }
    }

    return { error: error ?? new Error('No se pudo guardar el cliente.'), kind: 'failed' };
  }
}

/**
 * El cliente del exterior ya guardado sin CUIT del país o sin ID impositivo, con el que trae el receptor (decidido el
 * 17/12 para el CUIT del país y el 20/12 para el ID impositivo: es el mismo cliente y se actualiza). Si la base no lo
 * deja, sigue siendo el mismo cliente, sin ellos: no falla el guardado.
 */
async function completeCountryCuit(
  store: NonNullable<ClientSavePorts['clients']>,
  saved: StoredClient,
  data: ClientData,
): Promise<ClientSaveResult> {
  const cuitPais = saved.cuitPais === undefined ? data.cuitPais : undefined;
  const idImpositivo = saved.idImpositivo?.trim() ? undefined : data.idImpositivo?.trim() || undefined;

  if ((cuitPais === undefined && idImpositivo === undefined) || data.numeroDocumento !== undefined || !store.update) {
    return { client: saved, kind: 'already-saved' };
  }

  try {
    const client = await store.update(
      saved.id,
      { ...(cuitPais === undefined ? {} : { cuitPais }), ...(idImpositivo === undefined ? {} : { idImpositivo }) },
      { expectedUpdatedAt: saved.updatedAt },
    );

    return {
      client,
      ...(cuitPais === undefined ? {} : { countryCuitAdded: true as const }),
      kind: 'already-saved',
      ...(idImpositivo === undefined ? {} : { taxIdAdded: true as const }),
    };
  } catch {
    return { client: saved, kind: 'already-saved' };
  }
}

function isDocumentTaken(error: unknown): boolean {
  return (
    error instanceof AppError &&
    error.code === 'CLIENT_ALREADY_EXISTS' &&
    (error.details as { readonly campo?: unknown } | undefined)?.campo === 'documento'
  );
}

/** La razón de la base en un error (el `LocalDataError`, o el que lleva como causa el `LOCAL_DATA_ERROR` del CLI). */
export function localDataReasonOf(error: unknown): LocalDataError['reason'] | undefined {
  for (let current = error, depth = 0; current instanceof Error && depth < 5; depth += 1) {
    if (current instanceof LocalDataError) {
      return current.reason;
    }

    current = current.cause;
  }

  return undefined;
}

/**
 * Si el comprobante quedó guardado en esta computadora con ese CAE, para vincularlo: guardado, completado o
 * reemplazando a otro. Si falló, se salteó, es CAEA o no hay base (`undefined`), no.
 */
export function isVoucherLinkable(report: LocalSaveReport | undefined): boolean {
  if (!report) {
    return false;
  }

  return (
    report.kind === 'saved' || report.kind === 'replaced' || (report.kind === 'already-saved' && !report.replacedBy)
  );
}

/** El vínculo de lo emitido con el cliente guardado: el `clienteGuardado` del `--json`, con `nuevo` (diseño P3). */
export function savedClientLinkOf(save: EmittedClientSave | undefined): SavedClientLink | undefined {
  const result = save?.result;

  return result?.kind === 'created' || result?.kind === 'already-saved'
    ? { ...savedClientLink(result.client), nuevo: result.kind === 'created' }
    : undefined;
}

const INTERRUPTED: EmittedClientSave = {
  result: { error: new Error('Se dejó de esperar a la base de clientes.'), kind: 'failed' },
};

/**
 * Guarda los receptores de una emisión (uno o un lote) después de guardar cada comprobante, de a uno: crea o encuentra
 * el cliente (`saveReceiverAsClient`), vincula el comprobante por su CAE (`linkClient`) y anota el último uso (también
 * en P1, como `--cliente`). `build` arma los datos adentro: si tira, es `failed`. Un receptor repetido en el lote se
 * crea una vez. Después de una falla de la base que no se arregla sola (`isLasting`), el resto queda `skipped`, como
 * `createLocalRecorder`. Con `abandoned` (la segunda Ctrl+C) se deja de esperar: el comprobante ya está guardado.
 */
export function createClientSaver(
  ports: ClientSavePorts,
  options: {
    readonly abandoned?: Promise<unknown>;
    /**
     * Empieza (`true`) y termina (`false`) cada guardado, como el del comprobante: ARCA ya contestó, así la primera
     * Ctrl+C lo dice. Un error suyo se ignora.
     */
    readonly onSaving?: (saving: boolean) => void;
  } = {},
): (build: () => ClientData, cae: string) => Promise<EmittedClientSave> {
  const createdNow = new Set<string>();
  let lasting = false;
  let interrupted = false;
  const abandoned = options.abandoned?.then(() => {
    interrupted = true;

    return INTERRUPTED;
  });

  const run = async (build: () => ClientData, cae: string): Promise<EmittedClientSave> => {
    let data: ClientData;

    try {
      data = build();
    } catch (error) {
      return { result: { error, kind: 'failed' } };
    }

    const result = await saveReceiverAsClient(ports.clients, data, () => interrupted);

    if (result.kind !== 'created' && result.kind !== 'already-saved') {
      const reason = result.kind === 'failed' ? localDataReasonOf(result.error) : undefined;

      lasting ||= reason !== undefined && isLasting(reason);

      return { result };
    }

    const { id } = result.client;
    const repeated = result.kind === 'already-saved' && createdNow.has(id);

    if (result.kind === 'created') {
      createdNow.add(id);
    }

    // Con Ctrl+C ya se entregó lo emitido: no se sigue vinculando ni anotando en segundo plano. Un `create` que ya
    // estaba en curso no se puede cortar: ese cliente puede quedar guardado, sin el vínculo.
    if (interrupted) {
      return INTERRUPTED;
    }

    const link = await settle(async () => ports.vouchers?.linkClient(cae, id));
    const touched = await settle(async () => ports.clients?.touch?.(id));

    return {
      result,
      ...(link.value === undefined ? {} : { link: link.value }),
      ...(link.error === undefined ? {} : { linkFailed: link.error }),
      ...(repeated ? { repeated } : {}),
      ...(touched.error === undefined ? {} : { useFailed: touched.error }),
    };
  };

  return async (build, cae) => {
    if (lasting) {
      return { result: { kind: 'skipped' } };
    }

    if (interrupted) {
      return INTERRUPTED;
    }

    const work = run(build, cae);

    notify(options.onSaving, true);

    try {
      return await (abandoned ? Promise.race([work, abandoned]) : work);
    } finally {
      notify(options.onSaving, false);
    }
  };
}

function notify(onSaving: ((saving: boolean) => void) | undefined, saving: boolean): void {
  try {
    onSaving?.(saving);
  } catch {
    // Es un aviso para quien muestra la espera: no cambia el guardado.
  }
}

/** Lo que devolvió `run` o su error. */
async function settle<T>(run: () => Promise<T>): Promise<{ readonly error?: unknown; readonly value?: T }> {
  try {
    return { value: await run() };
  } catch (error) {
    return { error: error ?? new Error('No se pudo completar.') };
  }
}

/**
 * Lo que hace falta saber de la base antes de ofrecer guardar el receptor en el asistente: si ya está guardado (por
 * documento o, del exterior, `findSameForeignClient`) o si la base no se puede leer (entonces no se ofrece).
 */
export type ClientOfferLookup =
  { readonly kind: 'read'; readonly saved?: StoredClient } | { readonly kind: 'unreadable' };

/** Ver `ClientOfferLookup`: lo usa el asistente (`save-client.flow.ts`) antes de preguntar. Nunca tira. */
export async function lookupClientToOffer(
  store: Pick<ClientStore, 'findByDocument' | 'list'>,
  data: Pick<ClientData, 'cuitPais' | 'domicilio' | 'idImpositivo' | 'nombre' | 'numeroDocumento' | 'pais'>,
): Promise<ClientOfferLookup> {
  try {
    const saved =
      data.numeroDocumento === undefined
        ? findSameForeignClient(await store.list(), data)
        : await store.findByDocument(data.numeroDocumento);

    return saved ? { kind: 'read', saved } : { kind: 'read' };
  } catch {
    return { kind: 'unreadable' };
  }
}

/**
 * El asistente, después de emitir, con el receptor ya guardado (`lookupClientToOffer`): no se ofrece guardarlo, pero
 * si es del exterior sin CUIT del país o sin ID impositivo y lo emitido lo trae, se le suma, como con `--guardar-cliente`
 * (`completeCountryCuit`). Lo que pasó, para avisarlo con `describeEmittedClientSave`, o nada si no había qué sumar o
 * la base no lo dejó. Nunca tira.
 */
export async function completeRecognizedClient(
  store: Pick<ClientStore, 'update'>,
  saved: StoredClient,
  data: ClientData,
): Promise<EmittedClientSave | undefined> {
  const result = await completeCountryCuit(store, saved, data);

  return result.kind === 'already-saved' && (result.countryCuitAdded || result.taxIdAdded) ? { result } : undefined;
}

/**
 * "Sí, guardarlo" del asistente (CLIENTES-1 PR 5, criterio 12): lo mismo que `--guardar-cliente` (`createClientSaver`)
 * con lo emitido, que ya se guardó antes del PDF: guarda el receptor (`data`, con el alias y el nombre que se eligieron),
 * lo vincula por el CAE y anota el último uso. Nunca tira.
 */
export async function saveEmittedClient(
  ports: ClientSavePorts,
  data: ClientData,
  cae: string,
): Promise<EmittedClientSave> {
  return createClientSaver(ports)(() => data, cae);
}
