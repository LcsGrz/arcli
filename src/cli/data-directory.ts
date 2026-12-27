import envPaths from 'env-paths';
import { resolve } from 'node:path';

import { isTestRun } from '../lib/test-run';

/** La de `ARCLI_CONFIG_DIR`, si está definida. */
export function customDataDirectory(): string | undefined {
  const custom = process.env.ARCLI_CONFIG_DIR?.trim();

  return custom ? resolve(custom) : undefined;
}

/**
 * Las variables con las que otro proceso usa esta misma carpeta. También la de siempre, ya resuelta: en Linux sale de
 * `XDG_CONFIG_HOME`, que puede estar solo en la terminal o solo en systemd.
 */
export const dataDirectoryEnvironment = (): Readonly<Record<string, string>> => ({
  ARCLI_CONFIG_DIR: resolve(dataDirectory()),
});

/**
 * Carpeta de datos de ARCLI: la config, los tickets, los certificados y los cachés. Es el unico lugar
 * que conoce la de siempre y que lee `ARCLI_CONFIG_DIR`, que usa otra: para tener una config aparte o para los tests de
 * punta a punta, que no pueden tocar la real. Todo lo demas la recibe.
 *
 * La de siempre es la que eligio `conf` (la saca de `env-paths`): cambiarla deja a cada usuario sin su config.
 */
export function dataDirectory(): string {
  const custom = customDataDirectory();

  if (custom !== undefined) {
    return custom;
  }

  // Un test corrido desde otra carpeta no carga el setup que lo aísla, y escribía en la real.
  if (isTestRun()) {
    throw new Error('Los tests no usan la carpeta de datos real: definí ARCLI_CONFIG_DIR.');
  }

  return envPaths('arcli', { suffix: '' }).config;
}
