import type { Ora } from 'ora';

import { resolveCuit } from '../modules/config/arca-profile';
import { type ArcliConfig, type ArcliEnvironment, areBackupsEnabled } from '../modules/config/config.schemas';
import { toLocalDataAppError } from '../modules/local-data/local-data-app-errors';
import {
  type LocalDataBackupView,
  type LocalDatabaseRef,
  type LocalDataPort,
  type LocalDataStatus,
  readLocalDataStatus,
} from '../modules/local-data/local-data-status';
import {
  describeClientDatabase,
  describePendingDatabase,
  describeReceivedDatabase,
  describeVoucherDatabase,
  listClientBackups,
  listReceivedBackups,
  listVoucherBackups,
  restoreClientBackup,
  restoreReceivedBackup,
  restoreVoucherBackup,
} from '../services/data';
import { systemClock } from '../services/time/system-clock';

import { dataDirectory } from './data-directory';
import { LOCAL_RECORDS_BUSY_TEXT } from './local-records';
import { startSpinner } from './spinner';
import { CLI_VERSION } from './version';

/*
 * DATOS-1: las bases locales de un CUIT para `arcli datos` y Configuración > Datos locales del asistente, sobre los
 * adaptadores de src/services/data. Una sola fábrica, así los comandos y el asistente miran y restauran igual. Cada
 * operación abre y cierra la base: restaurar desde el asistente no deja una conexión vieja abierta.
 */

/**
 * El `LocalDataPort` real de un CUIT, en `datos/` de la carpeta de datos. `onWaiting`: la base está tomada y se vuelve a
 * intentar al describirla (hasta unos 30 s).
 */
function openLocalDataPort(cuit: string, onWaiting: () => void): LocalDataPort {
  const base = { clock: systemClock, cuit, dataDirectory: dataDirectory(), version: CLI_VERSION };
  const vouchers = (environment: ArcliEnvironment) => ({ ...base, environment });
  const since = (value: string | undefined) => (value === undefined ? {} : { since: value });

  return {
    async describe(database, from) {
      if (database.base === 'clientes') {
        const { clients, ...rest } = await describeClientDatabase({ ...base, onWaiting, ...since(from) });

        return { ...rest, records: clients };
      }

      if (database.base === 'pendientes') {
        const { pendings, ...rest } = await describePendingDatabase({ ...vouchers(database.environment), onWaiting });

        return { ...rest, records: pendings };
      }

      if (database.base === 'recibidos') {
        return describeReceivedDatabase({ ...vouchers(database.environment), onWaiting, ...since(from) });
      }

      const { vouchers: records, ...rest } = await describeVoucherDatabase({
        ...vouchers(database.environment),
        onWaiting,
        ...since(from),
      });

      return { ...rest, records };
    },
    listBackups(database) {
      if (database.base === 'clientes') {
        return listClientBackups(base);
      }

      return (database.base === 'recibidos' ? listReceivedBackups : listVoucherBackups)(vouchers(database.environment));
    },
    restore(database, backup) {
      if (database.base === 'clientes') {
        return restoreClientBackup(base, backup);
      }

      return (database.base === 'recibidos' ? restoreReceivedBackup : restoreVoucherBackup)(
        vouchers(database.environment),
        backup,
      );
    },
  };
}

/** Las bases locales del CUIT de la config: sin CUIT, `CONFIGURATION_ERROR` antes de tocar nada. */
export interface LocalData {
  readonly backupsEnabled: boolean;
  readonly cuit: string;
  readonly port: LocalDataPort;
  /** Para el spinner de la base tomada, si arrancó: antes de escribir o preguntar algo. */
  readonly stopWaiting: () => void;
}

export interface OpenLocalDataOptions {
  /** Sin spinner aunque la base esté tomada: con `--json`. Sin terminal, `startSpinner` ya no muestra nada. */
  readonly quiet?: boolean;
}

/**
 * Las bases del CUIT de la config. Si al describir una la base está tomada, arranca un spinner en stderr con
 * `LOCAL_RECORDS_BUSY_TEXT` (como `consultar`), que se detiene con `stopWaiting` o `withLocalDataWaiting`.
 */
export function openLocalData(
  config: Pick<ArcliConfig, 'copias' | 'cuit'>,
  options: OpenLocalDataOptions = {},
): LocalData {
  const cuit = String(resolveCuit(config));
  let spinner: Ora | null = null;
  const onWaiting = () => {
    if (!spinner && !options.quiet) {
      spinner = startSpinner(LOCAL_RECORDS_BUSY_TEXT);
    }
  };

  return {
    backupsEnabled: areBackupsEnabled(config),
    cuit,
    port: openLocalDataPort(cuit, onWaiting),
    stopWaiting: () => {
      spinner?.stop();
      spinner = null;
    },
  };
}

/** Corre `run` y, pase lo que pase, detiene el spinner de la base tomada. */
export async function withLocalDataWaiting<T>(localData: LocalData, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } finally {
    localData.stopWaiting();
  }
}

/** `arcli datos`: las bases de `environments` (sin, los dos) y la de clientes. */
export function readLocalData(
  localData: LocalData,
  environments?: readonly ArcliEnvironment[],
): Promise<LocalDataStatus> {
  return readLocalDataStatus(localData.port, {
    backupsEnabled: localData.backupsEnabled,
    cuit: localData.cuit,
    dataDirectory: dataDirectory(),
    ...(environments === undefined ? {} : { environments }),
  });
}

/** Las copias de una base, de la más nueva a la más vieja. Un `LocalDataError` sale como `LOCAL_DATA_ERROR`. */
export async function listLocalBackups(
  localData: LocalData,
  database: LocalDatabaseRef,
): Promise<readonly LocalDataBackupView[]> {
  try {
    return await localData.port.listBackups(database);
  } catch (error) {
    throw toLocalDataAppError(error, 'read');
  }
}
