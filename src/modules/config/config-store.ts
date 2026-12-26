/**
 * El puerto del almacenamiento de la config (ARQ-12 PR 3): el núcleo lee y escribe por acá, y `conf` queda en el
 * adaptador, con el turno que evita que dos ARCLI se pisen.
 */

import { dataFilePath } from '../../lib/files/require-data-directory';

/** El nombre del archivo de la config en la carpeta de datos, sin `.json`. */
export const CONFIG_FILE_NAME = 'config';

/** La ruta del config.json, sin leerlo: la usan el adaptador y el guardarraíl de los tests. */
export function configFilePath(directory: string): string {
  return dataFilePath(directory, CONFIG_FILE_NAME);
}

/** Lo guardado en el archivo, sin validar. */
export type StoredConfig = Record<string, unknown>;

/** Un JSON de la carpeta de datos (config.json, monotributo.json): el adaptador está en src/services/files. */
export interface ConfigStore {
  readonly path: string;
  /** Con varios CUIT, el archivo del elegido en la última lectura (`issuer-config-store.ts`); con uno solo no está. */
  readonly issuerPath?: string;
  /** No espera nunca. `{}` si no existe o no es un objeto; JSON inválido: SyntaxError, salvo un caché, que lo toma como vacío. */
  read(): StoredConfig;
  /**
   * Relee, aplica y escribe lo que devuelva (`undefined`: no escribe), sin que otro proceso cambie el archivo en el
   * medio. Si `change` lanza, no escribe. Si lo está cambiando otro, espera y, si no lo suelta, lanza `EBUSY` sin correr
   * `change`; con `ifBusy: 'skip'` no espera ni lanza: no hace nada.
   */
  update(
    change: (saved: StoredConfig) => StoredConfig | undefined,
    options?: { readonly ifBusy?: 'skip' | 'wait' },
  ): void;
}
