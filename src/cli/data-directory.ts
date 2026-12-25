import envPaths from 'env-paths';
import { resolve } from 'node:path';

/**
 * Carpeta de datos de ARCLI: la config, los tickets, los certificados y los cachés. Es el unico lugar
 * que conoce la de siempre y que lee `ARCLI_CONFIG_DIR`, que usa otra: para tener una config aparte o para los tests de
 * punta a punta, que no pueden tocar la real. Todo lo demas la recibe.
 *
 * La de siempre es la que eligio `conf` (la saca de `env-paths`): cambiarla deja a cada usuario sin su config.
 */
export function dataDirectory(): string {
  const custom = process.env.ARCLI_CONFIG_DIR?.trim();

  if (custom) {
    return resolve(custom);
  }

  // Un test corrido desde otra carpeta no carga el setup que lo aísla, y escribía en la real. `import.meta.env` lo ponen
  // vitest y `bun test`; en el ARCLI compilado, con Node, no existe.
  if ((import.meta as { readonly env?: { readonly MODE?: string } }).env?.MODE === 'test') {
    throw new Error('Los tests no usan la carpeta de datos real: definí ARCLI_CONFIG_DIR.');
  }

  return envPaths('arcli', { suffix: '' }).config;
}
