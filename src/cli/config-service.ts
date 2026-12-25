import { join } from 'node:path';

import { ConfigService } from '../modules/config/config.service';
import { openConfigFileStore } from '../services/files/conf-config-store';
import { nodeLocalFiles } from '../services/files/local-files';

import { dataDirectory } from './data-directory';

/** La config de la carpeta de datos. No queda nada abierto entre operaciones: no hay que cerrarla. */
export function openConfigService(): ConfigService {
  return new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(dataDirectory()) });
}

/** Una operacion sobre la config de la carpeta de datos. */
export function withConfigService<T>(run: (service: ConfigService) => T): T {
  return run(openConfigService());
}

/** Donde las versiones anteriores instalaban el plugin de PDF. */
export function oldPdfPluginPath(service: Pick<ConfigService, 'getPluginsPath'>): string {
  return join(service.getPluginsPath(), 'pdf');
}
