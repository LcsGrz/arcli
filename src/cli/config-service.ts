import { join } from 'node:path';

import { ConfigService } from '../modules/config/config.service';
import { openConfigFileStore } from '../services/files/conf-config-store';
import { nodeLocalFiles } from '../services/files/local-files';
import { PdfPlugin } from '../services/pdf/pdf-plugin';

import { dataDirectory } from './data-directory';

/** La config de la carpeta de datos. Quien la abre la cierra; para una sola operacion, `withConfigService`. */
export function openConfigService(): ConfigService {
  return new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(dataDirectory()) });
}

/** Lo que no hay que esperar: con una promesa, la config se cerraria antes de que termine. */
export type Synchronous<T> = T extends PromiseLike<unknown> ? never : T;

/** Abre la config, hace una operacion sincronica y la cierra. */
export function withConfigService<T>(run: (service: ConfigService) => Synchronous<T>): Synchronous<T> {
  const service = openConfigService();

  try {
    return run(service);
  } finally {
    service.close();
  }
}

/** El plugin de PDF de la carpeta de datos, con el navegador de `pdfNavegador`. */
export function openPdfPlugin(
  service: Pick<ConfigService, 'getPluginsPath'>,
  configuredBrowser: string | undefined,
): PdfPlugin {
  return new PdfPlugin({ configuredBrowser, path: join(service.getPluginsPath(), 'pdf') });
}
