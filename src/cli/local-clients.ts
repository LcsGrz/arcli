import type { Ora } from 'ora';

import type { ClientStore } from '../modules/clients/client-store';
import { resolveCuit } from '../modules/config/arca-profile';
import { type ArcliConfig, areBackupsEnabled } from '../modules/config/config.schemas';
import { toLocalDataAppError } from '../modules/local-data/local-data-app-errors';
import type { LocalDatabaseRef } from '../modules/local-data/local-data-status';
import { describeBackupFailure } from '../modules/local-data/local-save.presenter';
import { openSqliteClientStore } from '../services/data';
import { systemClock } from '../services/time/system-clock';

import { dataDirectory } from './data-directory';
import { LOCAL_RECORDS_BUSY_TEXT } from './local-records';
import { startSpinner } from './spinner';
import { CLI_VERSION } from './version';

/*
 * CLIENTES-1: la base de clientes del CUIT de la config (`datos/<CUIT>/clientes.db`) para los comandos `arcli clientes`
 * y, mañana, el asistente. Una sola fábrica, como `local-records.ts` y `local-data.ts`: así todas las superficies
 * abren la base igual, con las copias de la clave `copias`, el spinner de la base tomada y los mismos errores.
 */

const CLIENTS_DATABASE: LocalDatabaseRef = { base: 'clientes' };

export interface LocalClients {
  /** Las copias diarias que no se pudieron hacer al guardar, como avisos (lo guardado vale igual). */
  readonly backupWarnings: () => readonly string[];
  /**
   * El store, con los errores de la base (`LocalDataError`) como `LOCAL_DATA_ERROR` y la sugerencia de volver a una
   * copia de clientes (`arcli datos restaurar ultima --clientes`). Cada operación detiene el spinner de la base tomada
   * al terminar.
   */
  readonly store: ClientStore;
}

export interface OpenLocalClientsOptions {
  /** Sin spinner aunque la base esté tomada: con `--json`. Sin terminal, `startSpinner` ya no muestra nada. */
  readonly quiet?: boolean;
}

/** Cada método del store, con los errores de la base traducidos y el spinner detenido al terminar. */
function guardStore(store: ClientStore, stopWaiting: () => void): ClientStore {
  const guard =
    <A extends unknown[], R>(run: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      try {
        return await run(...args);
      } catch (error) {
        throw toLocalDataAppError(error, 'read', CLIENTS_DATABASE);
      } finally {
        stopWaiting();
      }
    };

  return {
    create: guard((data) => store.create(data)),
    findByAlias: guard((alias) => store.findByAlias(alias)),
    findByDocument: guard((numeroDocumento) => store.findByDocument(numeroDocumento)),
    findById: guard((id) => store.findById(id)),
    list: guard((filter) => store.list(filter)),
    remove: guard((id) => store.remove(id)),
    resolve: guard((ref) => store.resolve(ref)),
    touch: guard((id) => store.touch(id)),
    update: guard((id, changes, options) => store.update(id, changes, options)),
  };
}

/**
 * Los clientes del CUIT de la config. Sin CUIT, `CONFIGURATION_ERROR` antes de tocar nada. No abre la base hasta la
 * primera operación, y leer sin base no la crea.
 */
export function openLocalClients(
  config: Pick<ArcliConfig, 'copias' | 'cuit'>,
  options: OpenLocalClientsOptions = {},
): LocalClients {
  const cuit = String(resolveCuit(config));
  const backupWarnings: string[] = [];
  let spinner: Ora | null = null;

  const store = openSqliteClientStore({
    backups: { enabled: areBackupsEnabled(config) },
    clock: systemClock,
    cuit,
    dataDirectory: dataDirectory(),
    onBackupFailed: ({ reason }) => backupWarnings.push(describeBackupFailure(reason)),
    onWaiting: () => {
      if (!spinner && !options.quiet) {
        spinner = startSpinner(LOCAL_RECORDS_BUSY_TEXT);
      }
    },
    version: CLI_VERSION,
  });

  return {
    backupWarnings: () => [...backupWarnings],
    store: guardStore(store, () => {
      spinner?.stop();
      spinner = null;
    }),
  };
}
