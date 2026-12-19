import { AppError, InputValidationError } from '../../lib/errors/app-error';
import type { BankAccount } from '../config/bank-accounts';
import { LocalDataError } from '../local-data/local-data-error';
import type { StoredVoucherRecord, VoucherRecordStore } from '../vouchers/voucher-record-store';

import { dropOldCountryCuit, extrasWithCountry, resolveNamedClientCountry } from './client-country';
import { clientAlreadyExistsError, clientNotFoundError, type SimilarClient } from './client-errors';
import {
  applyHabitualChanges,
  type HabitualFamily,
  habitualFamilyOf,
  hasHabitualChanges,
  resolveHabitualBankAccount,
} from './client-habitual';
import {
  assertClientCanBeSaved,
  type ClientCountries,
  type ClientEditInput,
  type ClientInput,
  parseClientEditInput,
  parseClientInput,
  type ParsedClient,
} from './client-input';
import { type ClientPadronOptions, completeClientFromPadron, padronChangesFor, padronCuitOf } from './client-padron';
import { clientDisplayName, formatClientDocumentNumber } from './client-rules';
import type { ClientChanges, ClientData, ClientStore, StoredClient } from './client-store';
import { describeClientVouchersFailure } from './client-warnings.presenter';

/**
 * Los casos de uso de `arcli clientes` (CLIENTES-1 PR 2): lo que los comandos (y mañana el asistente) llaman sin
 * lógica propia. Reciben los puertos ya armados; no saben de flags ni de terminal.
 */

/**
 * Cuántos comprobantes muestra `clientes ver` (diseño P3, decidido el 3/12).
 *
 * @internal Exportado para los tests.
 */
export const CLIENT_LATEST_VOUCHERS = 5;

/** Cuántos parecidos sugiere `CLIENT_NOT_FOUND`. */
const SIMILAR_CLIENTS = 3;

/** Un cliente guardado con lo que hay que avisar (el padrón que falló o que no se consultó). */
export interface ClientResult {
  readonly client: StoredClient;
  readonly warnings: readonly string[];
}

/** Lo que devuelve `editClient`: `saved` dice si se guardó algo (`--padron` en testing, solo, no guarda nada). */
export interface ClientEditResult extends ClientResult {
  readonly saved: boolean;
}

/**
 * El cliente de `<cliente>` (id, alias o documento). Si no está, `CLIENT_NOT_FOUND` con hasta 3 parecidos por nombre
 * (la búsqueda de la lista) en la sugerencia.
 */
export async function findClient(store: ClientStore, ref: string): Promise<StoredClient> {
  try {
    return await store.resolve(ref);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'CLIENT_NOT_FOUND') {
      throw error;
    }

    const similar = ref.trim() === '' ? [] : (await store.list(ref)).slice(0, SIMILAR_CLIENTS);

    throw clientNotFoundError(ref.trim(), similar.map(similarClient));
  }
}

/**
 * `Ñandú Norte SA` con `30-71222222-7`, `Acme Inc.` con `acme-us`: el nombre y lo que se escribe para encontrarlo (el
 * alias o el documento, que `<cliente>` acepta con guiones o puntos). Sin ninguno, solo el nombre.
 */
function similarClient(client: StoredClient): SimilarClient {
  const name = clientDisplayName(client);
  const handle = client.alias ?? formatClientDocumentNumber(client);

  return handle && handle !== name ? { handle, name } : { name };
}

/** Lo que muestra `clientes ver`: el cliente y sus últimos comprobantes de esta computadora, si tiene documento. */
export interface ClientDetail {
  readonly client: StoredClient;
  /** Del entorno de `vouchers`, del más nuevo al más viejo: por su documento o facturados con `--cliente`. */
  readonly vouchers: readonly StoredVoucherRecord[];
  /** La base de comprobantes que no se pudo leer: la ficha sale igual, con `vouchers` vacío. */
  readonly warnings: readonly string[];
}

/**
 * `clientes ver`: el cliente y sus últimos `CLIENT_LATEST_VOUCHERS` comprobantes guardados, buscando por su documento
 * en la base del entorno (`findByReceiver`). Lo emitido por fuera de ARCLI no está. Sin base de comprobantes, ninguno.
 * Si la base de comprobantes no se puede leer (`LocalDataError` o el `AppError` que arme quien llama), no corta: la
 * ficha sale sin comprobantes y con un aviso. La de clientes sí corta: es la ficha.
 */
export async function showClient(
  ports: { readonly clients: ClientStore; readonly vouchers: Pick<VoucherRecordStore, 'findByReceiver'> },
  ref: string,
): Promise<ClientDetail> {
  const client = await findClient(ports.clients, ref);

  try {
    return {
      client,
      // Por su documento y por el vínculo (`--cliente`): así aparecen también los de la E, que no tienen documento.
      vouchers: await ports.vouchers.findByReceiver(client.numeroDocumento, CLIENT_LATEST_VOUCHERS, client.id),
      warnings: [],
    };
  } catch (error) {
    if (!(error instanceof LocalDataError || error instanceof AppError)) {
      throw error;
    }

    return { client, vouchers: [], warnings: [describeClientVouchersFailure(error)] };
  }
}

/** Lo que necesitan `agregar` y `editar` además de la base. */
export interface ClientWriteOptions {
  /**
   * Las cuentas bancarias de la config, para la cuenta habitual (`--cuenta <nombre|CBU>`): se guarda el nombre de una
   * de ellas. Sin ellas, como sin cuentas guardadas: una cuenta habitual es error.
   */
  readonly bankAccounts?: readonly BankAccount[];
  /** La tabla de países de ARCA, para `paisDestino` por nombre; sin ella, solo el código. */
  readonly countries?: ClientCountries;
  /**
   * Al agregar, lo que va en `extras` además de lo que arma `addClient` (el nombre del país que ya se conoce, para uno
   * cargado por código: "Agregar desde tus comprobantes").
   */
  readonly extras?: ClientData['extras'];
  readonly padron: ClientPadronOptions;
}

/**
 * `clientes agregar`: valida lo escrito, completa desde el padrón lo que falta (un CUIT, `padron.enabled`, en
 * producción), mira lo mínimo para guardar y lo crea. El padrón que falla no corta: queda en `warnings`.
 */
export async function addClient(
  store: ClientStore,
  input: ClientInput,
  options: ClientWriteOptions,
): Promise<ClientResult> {
  const parsed = parseClientInput(input);

  // Los valores habituales van a la familia del cliente, que se sabe sin red (el padrón no cambia el documento ni el
  // país): un valor de la otra familia corta antes de la tabla de países y del padrón.
  const family = familyBeforeNetwork(parsed);
  const habitual = applyHabitualChanges(
    undefined,
    family,
    resolveHabitualBankAccount(parsed.habitual, family, options.bankAccounts ?? []),
  );

  // Uno repetido corta antes de la red (la tabla de países, el padrón). `create` lo vuelve a mirar en su transacción.
  await assertNotSaved(store, parsed.data);

  const written = await withCountry(parsed, options.countries);
  const completed = await completeClientFromPadron(written, options.padron);
  const withExtras =
    options.extras === undefined
      ? completed.data
      : { ...completed.data, extras: { ...completed.data.extras, ...options.extras } };
  const data = habitual === undefined ? withExtras : { ...withExtras, valoresPorDefecto: habitual };

  assertClientCanBeSaved(data);

  return { client: await store.create(data), warnings: completed.warnings };
}

/**
 * Lo validado sin red, con el país escrito por nombre ya resuelto con la tabla de ARCA y su nombre en `extras` (sobre
 * los `extras` que ya tenía el cliente, al editar).
 */
async function withCountry<T extends ClientChanges>(
  parsed: ParsedClient<T>,
  countries?: ClientCountries,
  extras?: ClientData['extras'],
): Promise<T> {
  if (parsed.countryName === undefined) {
    return parsed.data;
  }

  const country = await resolveNamedClientCountry(parsed.countryName, countries);
  const named = extrasWithCountry(extras, country);

  return { ...parsed.data, ...(named === undefined ? {} : { extras: named }), pais: country.code };
}

/** `CLIENT_ALREADY_EXISTS` si otro vigente ya tiene ese documento o ese alias (los dos ya normalizados). */
async function assertNotSaved(store: ClientStore, data: ClientData): Promise<void> {
  if (data.numeroDocumento !== undefined && (await store.findByDocument(data.numeroDocumento))) {
    throw clientAlreadyExistsError('documento');
  }

  if (data.alias !== undefined && (await store.findByAlias(data.alias))) {
    throw clientAlreadyExistsError('alias');
  }
}

/**
 * `clientes editar`: cambia solo lo que se pasó (`clear` vacía; `emails` reemplaza la lista) y, con `padron`, pisa
 * razón social, condición y domicilio con lo del padrón (lo escrito en esta misma corrida gana). Si el padrón falla,
 * corta sin cambiar nada. Si otro ARCLI lo cambió en el medio, `CLIENT_CHANGED`. `expectedUpdatedAt` es cuándo se
 * cambió el cliente que vio quien edita, si lo vio antes (el asistente, mientras elige qué cambiar): si otro ARCLI lo
 * cambió desde entonces, también `CLIENT_CHANGED`. Sin él, cuenta desde que se lee acá.
 */
export async function editClient(
  store: ClientStore,
  ref: string,
  input: ClientEditInput,
  options: ClientWriteOptions & { readonly expectedUpdatedAt?: string; readonly refreshFromPadron?: boolean },
): Promise<ClientEditResult> {
  const parsed = parseClientEditInput(input);

  if (
    Object.keys(parsed.data).length === 0 &&
    parsed.countryName === undefined &&
    !hasHabitualChanges(parsed.habitual) &&
    !options.refreshFromPadron
  ) {
    throw new InputValidationError(
      'No hay nada para cambiar.',
      { campo: 'cambios' },
      'Pasá el dato nuevo (`--telefono`, `--email`…), un valor habitual (`--concepto`, `--moneda`…), uno para vaciar (`--sin-telefono`, `--sin-moneda`…) o `--padron`.',
    );
  }

  // Que exista, antes de la red (la tabla de países, el padrón), y los valores habituales en su familia.
  const client = await findClient(store, ref);
  const habitual = habitualChangesOf(client, parsed, options.bankAccounts ?? []);
  const country = dropOldCountryCuit(client, await withCountry(parsed, options.countries, client.extras));
  const { changes } = country;
  let fromPadron: Awaited<ReturnType<typeof padronChangesFor>> = { changes: {}, warnings: [] };

  if (options.refreshFromPadron) {
    // Si esta misma corrida cambia el documento, se consulta el nuevo.
    const cuit = padronCuitOf(
      changes.tipoDocumento
        ? { numeroDocumento: changes.numeroDocumento ?? undefined, tipoDocumento: changes.tipoDocumento }
        : client,
    );

    if (cuit === undefined) {
      throw new InputValidationError(
        'El padrón se consulta por CUIT, y este cliente no tiene.',
        { campo: 'padron' },
        'Completá los datos a mano.',
      );
    }

    fromPadron = await padronChangesFor(cuit, options.padron);
  }

  const all = { ...fromPadron.changes, ...changes, ...habitual };

  // `--padron` en testing, solo: no hay nada que guardar.
  if (Object.keys(all).length === 0) {
    return { client, saved: false, warnings: fromPadron.warnings };
  }

  const updated = await store.update(client.id, all, {
    expectedUpdatedAt: options.expectedUpdatedAt ?? client.updatedAt,
  });

  return {
    client: updated,
    saved: true,
    warnings: country.warning === undefined ? fromPadron.warnings : [...fromPadron.warnings, country.warning],
  };
}

/**
 * La familia de los valores habituales sin red: del exterior si no tiene documento y tiene país, también uno escrito
 * por nombre que todavía no se resolvió con la tabla de ARCA (`countryName`).
 */
function familyBeforeNetwork(
  parsed: Pick<ParsedClient<ClientChanges>, 'countryName' | 'data'>,
  client?: Pick<ClientData, 'numeroDocumento' | 'pais'>,
): HabitualFamily {
  const { data } = parsed;
  const numeroDocumento =
    data.numeroDocumento === undefined ? client?.numeroDocumento : (data.numeroDocumento ?? undefined);
  const pais = parsed.countryName !== undefined ? 0 : data.pais === undefined ? client?.pais : (data.pais ?? undefined);

  return habitualFamilyOf({ numeroDocumento, pais });
}

/**
 * Los valores habituales de `editar`, en la familia del cliente como queda con los cambios: con un documento nuevo, un
 * cliente del exterior pasa a A, B y C. Sin nada que cambiar en ellos, nada (no pisa lo guardado).
 */
function habitualChangesOf(
  client: StoredClient,
  parsed: ParsedClient<ClientChanges>,
  bankAccounts: readonly BankAccount[],
): Pick<ClientChanges, 'valoresPorDefecto'> {
  if (!hasHabitualChanges(parsed.habitual)) {
    return {};
  }

  const family = familyBeforeNetwork(parsed, client);

  const changes = resolveHabitualBankAccount(parsed.habitual, family, bankAccounts);

  return { valoresPorDefecto: applyHabitualChanges(client.valoresPorDefecto, family, changes) ?? null };
}

/**
 * `clientes eliminar`, después de confirmar (eso es de quien llama: sin confirmación, `clientDeleteConfirmationError`):
 * lo marca y vacía sus datos. Devuelve quién era, para decirlo.
 */
export async function removeClient(store: ClientStore, client: StoredClient): Promise<StoredClient> {
  await store.remove(client.id);

  return client;
}
