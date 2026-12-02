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
  describeVoucherDatabase,
  listClientBackups,
  listVoucherBackups,
  restoreClientBackup,
  restoreVoucherBackup,
} from '../services/data';
import { systemClock } from '../services/time/system-clock';

import { dataDirectory } from './data-directory';
import { CLI_VERSION } from './version';

/*
 * DATOS-1: las bases locales de un CUIT para `arcli datos` y Configuración > Datos locales del asistente, sobre los
 * adaptadores de src/services/data. Una sola fábrica, así los comandos y el asistente miran y restauran igual. Cada
 * operación abre y cierra la base: restaurar desde el asistente no deja una conexión vieja abierta.
 */

/** El `LocalDataPort` real de un CUIT, en `datos/` de la carpeta de datos. */
function openLocalDataPort(cuit: string): LocalDataPort {
  const base = { clock: systemClock, cuit, dataDirectory: dataDirectory(), version: CLI_VERSION };
  const vouchers = (environment: ArcliEnvironment) => ({ ...base, environment });
  const since = (value: string | undefined) => (value === undefined ? {} : { since: value });

  return {
    async describe(database, from) {
      if (database.base === 'clientes') {
        const { clients, ...rest } = await describeClientDatabase({ ...base, ...since(from) });

        return { ...rest, records: clients };
      }

      const { vouchers: records, ...rest } = await describeVoucherDatabase({
        ...vouchers(database.environment),
        ...since(from),
      });

      return { ...rest, records };
    },
    listBackups(database) {
      return database.base === 'clientes'
        ? listClientBackups(base)
        : listVoucherBackups(vouchers(database.environment));
    },
    restore(database, backup) {
      return database.base === 'clientes'
        ? restoreClientBackup(base, backup)
        : restoreVoucherBackup(vouchers(database.environment), backup);
    },
  };
}

/** Las bases locales del CUIT de la config: sin CUIT, `CONFIGURATION_ERROR` antes de tocar nada. */
export interface LocalData {
  readonly backupsEnabled: boolean;
  readonly cuit: string;
  readonly port: LocalDataPort;
}

export function openLocalData(config: Pick<ArcliConfig, 'copias' | 'cuit'>): LocalData {
  const cuit = String(resolveCuit(config));

  return { backupsEnabled: areBackupsEnabled(config), cuit, port: openLocalDataPort(cuit) };
}

/** `arcli datos`: las bases de comprobantes de `environments` (sin, las dos) y la de clientes. */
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
