import { AppError } from '../../lib/errors/app-error';
import type { ClientStore, StoredClient } from '../../modules/clients/client-store';
import { describeSavedClientUses, describeUnreadableClients } from '../../modules/clients/client-warnings.presenter';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { LocalDataError } from '../../modules/local-data/local-data-error';
import { type LocalClients, openLocalClients } from '../local-clients';
import { writeLocalDataNotices } from '../local-records';

/*
 * Los clientes guardados en un flujo del asistente (CLIENTES-1 PR 4): "Cliente guardado" en el receptor, el documento
 * escrito que ya está guardado (P4 b) y la lista de la E. La base se abre recién en la primera búsqueda (sin base no
 * se crea nada) y, si no se puede leer, se avisa una sola vez por flujo y el flujo sigue a mano (§5): nunca corta una
 * factura.
 */

/** Lo que dice el aviso después del motivo: qué pasa ahora. */
const CONTINUES_BY_HAND = 'el receptor se carga a mano';

export interface AssistantClients {
  /** El cliente vigente con ese documento; sin base o si no se puede leer, ninguno. */
  readonly findByDocument: (numeroDocumento: string) => Promise<StoredClient | undefined>;
  /** Los vigentes, los más usados arriba (como `arcli clientes`); sin base o si no se puede leer, ninguno. */
  readonly list: () => Promise<readonly StoredClient[]>;
  /** La base, para anotar el último uso después del CAE; sin CUIT en la config, ninguna. */
  readonly store: () => ClientStore | undefined;
}

/** Un error de la base de clientes: los de la base (`LocalDataError`) ya traducidos a `LOCAL_DATA_ERROR`. */
export function isUnreadableClients(error: unknown): boolean {
  return error instanceof LocalDataError || (error instanceof AppError && error.code === 'LOCAL_DATA_ERROR');
}

/**
 * Después de emitir a un cliente guardado: el último uso (o, en la E, el nombre del país) que no se pudo anotar y las
 * copias que no se hicieron, en el panel de datos locales. Lo emitido no cambia, como con `--cliente`.
 */
export function writeSavedClientUseNotices(
  results: Parameters<typeof describeSavedClientUses>[0],
  ...opened: ReadonlyArray<Pick<LocalClients, 'takeBackupWarnings'> | undefined>
): void {
  writeLocalDataNotices([
    ...describeSavedClientUses(results),
    ...opened.flatMap((saved) => saved?.takeBackupWarnings() ?? []).map((text) => ({ text })),
  ]);
}

/** El aviso de la base de clientes que no se puede leer, en el panel de datos locales (stderr). */
export function writeUnreadableClients(error: unknown, then: string = CONTINUES_BY_HAND, base?: string): void {
  writeLocalDataNotices([{ text: describeUnreadableClients(error, then, base) }]);
}

/**
 * Corre `run` de un menú de lo guardado (Clientes, Ítems); si la base no se puede leer, lo avisa (una vez por intento),
 * devuelve `otherwise` y el menú sigue: el asistente no se corta. `base`: cómo se la nombra, si no es "clientes".
 */
export async function withReadableBase<T>(
  run: () => Promise<T>,
  { base, otherwise, then }: { readonly base?: string; readonly otherwise: T; readonly then: string },
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isUnreadableClients(error)) {
      throw error;
    }

    writeUnreadableClients(error, then, base);

    return otherwise;
  }
}

/**
 * Los clientes de un flujo: uno por flujo (lo arman sus pasos), así el aviso de la base ilegible sale una sola vez y
 * la lista se lee una vez. Sin CUIT en la config, no hay base: ninguno, sin aviso.
 */
export function assistantClients(
  config: Pick<ArcliConfig, 'copias' | 'cuit'>,
  /** Qué pasa si la base no se puede leer, para el aviso. */
  whenUnreadable: string = CONTINUES_BY_HAND,
): AssistantClients {
  let store: ClientStore | undefined;
  let listed: Promise<readonly StoredClient[]> | undefined;
  let warned = false;

  const open = (): ClientStore | undefined => {
    if (!config.cuit) {
      return undefined;
    }

    store ??= openLocalClients(config).store;

    return store;
  };

  async function guard<T>(read: (clients: ClientStore) => Promise<T>, fallback: T): Promise<T> {
    const clients = open();

    if (!clients) {
      return fallback;
    }

    try {
      return await read(clients);
    } catch (error) {
      if (!isUnreadableClients(error)) {
        throw error;
      }

      if (!warned) {
        warned = true;
        writeUnreadableClients(error, whenUnreadable);
      }

      return fallback;
    }
  }

  return {
    findByDocument: (numeroDocumento) => guard((clients) => clients.findByDocument(numeroDocumento), undefined),
    list: () => (listed ??= guard((clients) => clients.list(), [])),
    store: open,
  };
}
