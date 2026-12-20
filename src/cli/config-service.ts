import { join } from 'node:path';

import { ConfigService } from '../modules/config/config.service';
import { openConfigFileStore } from '../services/files/conf-config-store';
import { nodeLocalFiles } from '../services/files/local-files';
import { PdfPlugin } from '../services/pdf/pdf-plugin';

import { dataDirectory } from './data-directory';

/** La config de la carpeta de datos. No queda nada abierto entre operaciones: no hay que cerrarla. */
export function openConfigService(): ConfigService {
  return new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(dataDirectory()) });
}

/** Una operacion sobre la config de la carpeta de datos. */
export function withConfigService<T>(run: (service: ConfigService) => T): T {
  return run(openConfigService());
}

/** El plugin de PDF de la carpeta de datos, con el navegador de `pdfNavegador`. */
export function openPdfPlugin(
  service: Pick<ConfigService, 'getPluginsPath'>,
  configuredBrowser: string | undefined,
): PdfPlugin {
  return new PdfPlugin({ configuredBrowser, path: join(service.getPluginsPath(), 'pdf') });
}
