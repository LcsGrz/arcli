import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { CONFIG_COPY_FILE_NAME, type ConfigFiles } from '../../modules/config/issuer-config-store';
import { resolveLocalDataFolder } from '../../modules/local-data/local-data-files';

import { openConfigFileStore } from './conf-config-store';
import { writeOwnerOnlyFiles } from './write-owner-only-files';

/** Los config.json de la carpeta de datos: el de la raíz y el de cada CUIT, junto a sus datos. */
export function openConfigFiles(dataDirectory: string): ConfigFiles {
  const root = openConfigFileStore(dataDirectory);

  return {
    hasIssuerList: () => readFileSync(root.path, 'utf8').includes('"emisores"'),
    issuer: (cuit) => openConfigFileStore(resolveLocalDataFolder(dataDirectory, cuit)),
    keepCopy(path) {
      if (existsSync(path)) {
        writeOwnerOnlyFiles(dirname(path), [{ data: readFileSync(path), name: CONFIG_COPY_FILE_NAME }], {
          replace: true,
        });
      }
    },
    root,
  };
}
