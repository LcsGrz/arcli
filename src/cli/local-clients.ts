import type { Ora } from 'ora';

import { AppError } from '../lib/errors/app-error';
import { findClient } from '../modules/clients/client-actions';
import { removedHabitualAccountWarnings } from '../modules/clients/client-habitual';
import type { ClientStore, StoredClient } from '../modules/clients/client-store';
import { describeSavedClientUses } from '../modules/clients/client-warnings.presenter';
import { resolveCuit } from '../modules/config/arca-profile';
import { type BankAccount, listBankAccounts } from '../modules/config/bank-accounts';
import { type ArcliConfig, areBackupsEnabled } from '../modules/config/config.schemas';
import type { ItemStore, StoredItem } from '../modules/items/item-store';
import { toClientsCopyError, toLocalDataAppError } from '../modules/local-data/local-data-app-errors';
import type { LocalDatabaseRef } from '../modules/local-data/local-data-status';
import {
  describeBackupFailure,
  type LocalSaveNotice,
  restoredTablesText,
} from '../modules/local-data/local-save.presenter';
import {
  type ClientsCopy,
  type ClientsDatabaseOptions,
  copyClientsAndItems,
  openSqliteClientStore,
  openSqliteItemStore,
} from '../services/data';
import { systemClock } from '../services/time/system-clock';

import { dataDirectory } from './data-directory';
import { LOCAL_RECORDS_BUSY_TEXT, writeLocalDataNotices, writeLocalDataNoticesAfterJson } from './local-records';
import { startSpinner } from './spinner';
import { CLI_VERSION } from './version';

/*
 * CLIENTES-1: la base de clientes del CUIT de la config (`datos/<CUIT>/clientes.db`) para los comandos `arcli clientes` y
 * `arcli items`, y el asistente. Una sola fábrica, como `local-records.ts` y `local-data.ts`: así todas las superficies
 * abren la base igual, con las copias de la clave `copias`, el spinner de la base tomada y los mismos errores.
 */

const CLIENTS_DATABASE: LocalDatabaseRef = { base: 'clientes' };

export interface LocalSaved<Store> {
  /**
   * Lo que pasó en la base al guardar y no la hizo fallar, como avisos: las copias diarias que no se pudieron hacer (lo
   * guardado vale igual) y las tablas que faltaban y se volvieron a crear vacías. Leerlos los saca: en una sesión con
   * varios guardados (el menú Clientes del asistente), cada uno avisa solo lo suyo y lo de antes no se repite.
   */
  readonly takeBackupWarnings: () => readonly string[];
  /**
   * El store, con los errores de la base (`LocalDataError`) como `LOCAL_DATA_ERROR` y la sugerencia de volver a una
   * copia de clientes (`arcli datos restaurar ultima --clientes`). Cada operación detiene el spinner de la base tomada
   * al terminar.
   */
  readonly store: Store;
}

export type LocalClients = LocalSaved<ClientStore>;

export interface OpenLocalClientsOptions {
  /** Sin spinner aunque la base esté tomada: con `--json`. Sin terminal, `startSpinner` ya no muestra nada. */
  readonly quiet?: boolean;
  /** La base está tomada: para que lo diga el spinner de quien llama. */
  readonly onWaiting?: () => void;
}

/** Un método del store, con los errores de la base traducidos y el spinner detenido al terminar. */
type Guard = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => (...args: A) => Promise<R>;

const guardWith =
  (stopWaiting: () => void): Guard =>
  (run) =>
  async (...args) => {
    try {
      return await run(...args);
    } catch (error) {
      throw toLocalDataAppError(error, 'read', CLIENTS_DATABASE);
    } finally {
      stopWaiting();
    }
  };

const guardClients = (store: ClientStore, guard: Guard): ClientStore => ({
  create: guard((data) => store.create(data)),
  findByAlias: guard((alias) => store.findByAlias(alias)),
  findByDocument: guard((numeroDocumento) => store.findByDocument(numeroDocumento)),
  findById: guard((id) => store.findById(id)),
  list: guard((filter) => store.list(filter)),
  remove: guard((id) => store.remove(id)),
  resolve: guard((ref) => store.resolve(ref)),
  touch: guard((id) => store.touch(id)),
  update: guard((id, changes, options) => store.update(id, changes, options)),
});

const guardItems = (store: ItemStore, guard: Guard): ItemStore => ({
  create: guard((data) => store.create(data)),
  list: guard(() => store.list()),
  remove: guard((id) => store.remove(id)),
  touch: guard((ids) => store.touch(ids)),
  update: guard((updates) => store.update(updates)),
});

/**
 * Facturar a un cliente guardado (`--cliente`, CLIENTES-1 PR 3): la base se abre recién en la primera búsqueda, así un
 * comando sin `--cliente` ni clave `cliente` no toca clientes.db. Los ítems guardados que se nombran al facturar están en
 * la misma base y siguen la misma regla.
 */
export interface SavedClientsAccess {
  /** `findClient` sobre la base: `CLIENT_NOT_FOUND` con los parecidos, o `LOCAL_DATA_ERROR` si no se puede leer. */
  readonly find: (ref: string) => Promise<StoredClient>;
  /**
   * Los guardados, para `--guardar-cliente` (CLIENTES-1 PR 5): antes de ARCA, un alias de otro o la base que no se
   * puede leer (`LOCAL_DATA_ERROR`). Abre la base, así después del CAE `touchStore` la tiene para guardar.
   */
  readonly list: () => Promise<readonly StoredClient[]>;
  /** Los ítems guardados, para los que se nombran al facturar. Se leen una vez, también en un lote. */
  readonly items: () => Promise<readonly StoredItem[]>;
  /** Los avisos de la base que no cortan (las copias que no se pudieron hacer al anotar el último uso). */
  readonly notices: () => LocalSaveNotice[];
  /**
   * La base para anotar el último uso después del CAE (y, en la E, el nombre del país) y para guardar el receptor
   * (`--guardar-cliente`); sin ninguna búsqueda, nada.
   */
  readonly touchStore: () => ClientStore | undefined;
  /** Para anotar el último uso de los ítems después del CAE; si no se leyeron, nada. */
  readonly itemStore: () => ItemStore | undefined;
}

export function savedClientsAccess(
  config: Pick<ArcliConfig, 'copias' | 'cuit'>,
  options: OpenLocalClientsOptions = {},
): SavedClientsAccess {
  let opened: LocalClients | undefined;
  let openedItems: LocalSaved<ItemStore> | undefined;
  let items: Promise<readonly StoredItem[]> | undefined;
  const open = () => (opened ??= openLocalClients(config, options));

  return {
    find: (ref) => findClient(open().store, ref),
    itemStore: () => openedItems?.store,
    items: () => (items ??= (openedItems ??= openLocalItems(config, options)).store.list()),
    list: () => open().store.list(),
    notices: () =>
      [opened, openedItems].flatMap((saved) => saved?.takeBackupWarnings() ?? []).map((text) => ({ text })),
    touchStore: () => opened?.store,
  };
}

/**
 * Después de emitir con clientes guardados, en stderr (también con `--json`, después del JSON): el último uso que no se
 * pudo anotar y las copias que no se pudieron hacer. Lo emitido no cambia. Sin nada que avisar, nada.
 */
export async function writeSavedClientNotices(
  results: Parameters<typeof describeSavedClientUses>[0],
  access: SavedClientsAccess,
  json: boolean,
  options: {
    /**
     * Lo de cada comprobante ya se vio debajo de su recuadro (el resultado de un lote de texto), también el que no se
     * intentó guardar: quedan las copias de la base que no se pudieron hacer.
     */
    readonly perVoucherShown?: boolean;
  } = {},
): Promise<void> {
  // Sin `--json`, el comprobante salteado de un lote ya lo dice en sus avisos: no se repite en el panel.
  const perVoucher = options.perVoucherShown ? [] : describeSavedClientUses(results, { skipped: json });
  const notices = [...perVoucher, ...access.notices()];

  if (json) {
    await writeLocalDataNoticesAfterJson(notices);
  } else {
    writeLocalDataNotices(notices);
  }
}

/**
 * Un store de la base de clientes del CUIT de la config. Sin CUIT, `CONFIGURATION_ERROR` antes de tocar nada. No abre la
 * base hasta la primera operación, y leer sin base no la crea.
 */
function openLocalSaved<Store>(
  openStore: (options: ClientsDatabaseOptions) => Store,
  guardStore: (store: Store, guard: Guard) => Store,
  config: Pick<ArcliConfig, 'copias' | 'cuit'>,
  options: OpenLocalClientsOptions,
): LocalSaved<Store> {
  const cuit = String(resolveCuit(config));
  const backupWarnings: string[] = [];
  let spinner: Ora | null = null;

  const store = openStore({
    backups: { enabled: areBackupsEnabled(config) },
    clock: systemClock,
    cuit,
    dataDirectory: dataDirectory(),
    onBackupFailed: ({ reason }) => backupWarnings.push(describeBackupFailure(reason)),
    onTablesRestored: (tables) => backupWarnings.push(restoredTablesText(tables, CLIENTS_DATABASE)),
    onWaiting: () => {
      options.onWaiting?.();

      if (!spinner && !options.quiet) {
        spinner = startSpinner(LOCAL_RECORDS_BUSY_TEXT);
      }
    },
    version: CLI_VERSION,
  });

  return {
    takeBackupWarnings: () => backupWarnings.splice(0),
    store: guardStore(
      store,
      guardWith(() => {
        spinner?.stop();
        spinner = null;
      }),
    ),
  };
}

/** Los clientes guardados. */
export const openLocalClients = (
  config: Pick<ArcliConfig, 'copias' | 'cuit'>,
  options: OpenLocalClientsOptions = {},
): LocalClients => openLocalSaved(openSqliteClientStore, guardClients, config, options);

/** Los ítems guardados (`arcli items`), en la misma base. */
export const openLocalItems = (
  config: Pick<ArcliConfig, 'copias' | 'cuit'>,
  options: OpenLocalClientsOptions = {},
): LocalSaved<ItemStore> => openLocalSaved(openSqliteItemStore, guardItems, config, options);

/** `arcli emisores agregar --copiar-de`: los clientes y los ítems de un CUIT a otro. */
export async function copyLocalClients(from: string, to: string, quiet: boolean): Promise<ClientsCopy> {
  let spinner: Ora | null = null;
  let isRead = false;
  const optionsOf = (cuit: string): ClientsDatabaseOptions => ({
    clock: systemClock,
    cuit,
    dataDirectory: dataDirectory(),
    onWaiting: () => {
      spinner ??= quiet ? null : startSpinner(LOCAL_RECORDS_BUSY_TEXT);
    },
    version: CLI_VERSION,
  });

  try {
    return await copyClientsAndItems(optionsOf(from), optionsOf(to), () => {
      isRead = true;
    });
  } catch (error) {
    throw toClientsCopyError(error, isRead ? { cuit: to, isNew: true } : { cuit: from, isNew: false });
  } finally {
    (spinner as Ora | null)?.stop();
  }
}

/**
 * Después de eliminar cuentas de la config: los avisos de los clientes guardados que las tenían como cuenta habitual
 * (`removedHabitualAccountWarnings`). Sin cuentas eliminadas o sin CUIT, nada, y sin abrir la base; sin base, ninguno
 * (leer no la crea). Nunca lanza: la cuenta ya se eliminó. Si la base no se puede leer, se avisa que no se pudo revisar
 * (con la sugerencia del error de la base, si la trae).
 */
export async function removedAccountsClientWarnings(
  config: Pick<ArcliConfig, 'aliasCbu' | 'cbu' | 'copias' | 'cuentas' | 'cuit'>,
  removed: readonly BankAccount[] | undefined,
): Promise<string[]> {
  if (!removed?.length || config.cuit === undefined) {
    return [];
  }

  const unchecked = 'No se pudo revisar si la cuenta era la habitual de algún cliente';

  try {
    const clients = await openLocalClients(config, { quiet: true }).store.list();

    return removedHabitualAccountWarnings(clients, removed, {
      othersLeft: listBankAccounts(config).accounts.length > 0,
    });
  } catch (error) {
    // La sugerencia del error de la base (volver a una copia): `arcli clientes` fallaría igual.
    return [
      error instanceof AppError
        ? `${unchecked}: ${error.message}${error.suggestion ? ` ${error.suggestion}` : ''}`
        : `${unchecked}.`,
    ];
  }
}
