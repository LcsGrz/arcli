import type { Command } from 'commander';

import type { ArcliConfig } from '../modules/config/config.schemas';
import { configFilePath } from '../modules/config/config-store';
import { UnknownIssuerError } from '../modules/config/issuers';
import { readJsonFile } from '../services/files/read-json-file';

import { withConfigService } from './config-service';
import { dataDirectory } from './data-directory';
import { getGlobalOptions } from './global-options';

type OutputConfig = Pick<ArcliConfig, 'output'>;

/** Con un `--emisor` que no existe, `json` se puede leer igual: no es de ningún CUIT. */
function savedJsonDefault(): boolean {
  return (
    readJsonFile<{ output?: { jsonPorDefecto?: unknown } }>(configFilePath(dataDirectory())).output?.jsonPorDefecto ===
    true
  );
}

/** `json` de la config. Si la config no se puede leer, texto: el error de la config ya sale por su lado. */
export function readJsonDefault(): boolean {
  try {
    return withConfigService((service) => {
      return service.getConfig().output.jsonPorDefecto;
    });
  } catch (error) {
    return error instanceof UnknownIssuerError && savedJsonDefault();
  }
}

/**
 * La unica forma de decidir si un comando imprime JSON: `--json` o, sin el flag, `json=true` de la config. Sin
 * config a mano (comandos que no la necesitan), se lee al llamar.
 */
export function resolveOutputJson(command: Command, config?: OutputConfig): boolean {
  const flag = getGlobalOptions(command).json;

  if (typeof flag === 'boolean') {
    return flag;
  }

  return config ? config.output.jsonPorDefecto : readJsonDefault();
}
