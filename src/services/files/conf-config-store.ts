import Conf from 'conf';
import { basename, dirname, join } from 'node:path';

import { dataFilePath } from '../../lib/files/require-data-directory';
import { CONFIG_WAIT_MS } from '../../lib/time/times';
import { CONFIG_FILE_NAME, type ConfigStore, type StoredConfig } from '../../modules/config/config-store';
import { LocalDataError } from '../../modules/local-data/local-data-error';
import { takeFileTurn } from '../data';

/** Solo el dueño lee y escribe: guardan CUIT y cuentas bancarias. `conf` lo aplica también a un archivo que ya estaba. */
const OWNER_ONLY_FILE_MODE = 0o600;

export interface ConfConfigStoreOptions {
  /** El nombre del archivo, sin `.json`. */
  readonly configName: string;
  /** La carpeta de datos: la dice quien abre el archivo. */
  readonly cwd: string;
  /** Con JSON inválido: `throw` lanza `SyntaxError` y no toca el archivo; `empty` lo toma como vacío (un caché). */
  readonly invalid: 'empty' | 'throw';
}

/**
 * Un archivo JSON de la carpeta de datos detrás del puerto `ConfigStore`, sobre `conf`: escritura atómica, sin BOM,
 * con tabs y solo para el usuario: cada escritura deja el archivo en 0600, también uno viejo en 0644. `conf` se abre en la primera lectura, para que sus errores (JSON inválido, sin
 * permiso) salgan de `read` o `update` y no al armar el store.
 *
 * `update` relee y escribe con el turno del archivo (`.turno-<nombre>.db`, al lado): dos ARCLI que cambian claves
 * distintas a la vez guardan las dos. El sistema lo suelta si el proceso muere. Leer no lo pide: la escritura es atómica.
 * En Windows, `conf` ya reintenta 1 s el rename que un antivirus traba (`EPERM`, `EBUSY`).
 */
export function openConfConfigStore({ configName, cwd, invalid }: ConfConfigStoreOptions): ConfigStore {
  const path = dataFilePath(cwd, configName);
  const directory = dirname(path);
  let conf: Conf<StoredConfig> | undefined;
  const open = (): Conf<StoredConfig> =>
    (conf ??= new Conf<StoredConfig>({
      clearInvalidConfig: invalid === 'empty',
      configFileMode: OWNER_ONLY_FILE_MODE,
      configName,
      cwd: directory,
    }));

  return {
    path,
    read: () => open().store,
    update(change, { ifBusy = 'wait' } = {}) {
      const store = open();
      const release = takeTurn(path, ifBusy === 'wait' ? CONFIG_WAIT_MS : 0);

      if (release === 'busy') {
        if (ifBusy === 'skip') return;

        throw busyFileError(path);
      }

      try {
        const next = change(store.store);

        if (next !== undefined) {
          store.store = next;
        }
      } finally {
        release();
      }
    },
  };
}

/**
 * El turno para cambiar `path`, o `busy` si lo tiene otro. Si su archivo no se puede crear o abrir (por ejemplo, una
 * ruta muy larga en Windows) o la carpeta no admite bloqueos, se escribe sin él, como antes de que existiera: no poder
 * cuidar la config no es motivo para no guardarla, y si la carpeta no se puede escribir, lo dice la escritura. En
 * Windows, si abre pero el `BEGIN` falla por su `-journal`, cuenta como ocupado (`isSqliteJournalTaken`).
 */
function takeTurn(path: string, waitMs: number): (() => void) | 'busy' {
  try {
    return takeFileTurn(join(dirname(path), `.turno-${basename(path, '.json')}.db`), waitMs);
  } catch (error) {
    return error instanceof LocalDataError && error.reason === 'locked' ? 'busy' : () => undefined;
  }
}

/** Como el error de Node de un archivo ocupado: `describeFileError` lo traduce a "lo está usando otro programa". */
function busyFileError(path: string): NodeJS.ErrnoException {
  const code = 'EBUSY';

  return Object.assign(new Error(`${code}: resource busy or locked, write '${path}'`), {
    code,
    path,
    syscall: 'write',
  });
}

/** El config.json de la carpeta de datos. Con JSON inválido no se pisa: `read` lanza `SyntaxError`. */
export function openConfigFileStore(cwd: string): ConfigStore {
  return openConfConfigStore({ configName: CONFIG_FILE_NAME, cwd, invalid: 'throw' });
}
