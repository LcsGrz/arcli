import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';

import { withFilePath } from '../../lib/files/file-error';
import type { LocalFiles } from '../../lib/files/local-files';
import { pathInside } from '../../lib/paths/path-inside';

/** Lee en UTF-8; si falla sin decir con qué archivo (una carpeta, sin disco), el error lleva la ruta. */
export function readTextFile(path: string): string {
  return withFilePath(path, () => readFileSync(path, 'utf8'));
}

/** `mode & 0o777` de un archivo común; nada en Windows (no hay permisos POSIX), en una carpeta o si no se puede leer. */
function filePermissions(path: string): number | undefined {
  if (process.platform === 'win32') {
    return undefined;
  }

  try {
    const stats = statSync(path);

    return stats.isFile() ? stats.mode & 0o777 : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `LocalFiles.outsideUserFolder`. Compara las rutas reales: Windows puede dar la misma carpeta con el nombre corto
 * (`C:\Users\ANAGOM~1`) o por un enlace.
 */
function isOutsideUserFolder(path: string): boolean {
  if (process.platform !== 'win32') {
    return false;
  }

  try {
    return statSync(path).isFile() && !pathInside(realpathSync.native(homedir()), realpathSync.native(path));
  } catch {
    return false;
  }
}

/** Los archivos del disco, para el núcleo. */
export const nodeLocalFiles: LocalFiles = {
  exists: existsSync,
  outsideUserFolder: isOutsideUserFolder,
  permissions: filePermissions,
  readBytes: (path) => withFilePath(path, () => readFileSync(path)),
  readText: readTextFile,
};
