import { existsSync, readFileSync, statSync } from 'node:fs';

import { withFilePath } from '../../lib/files/file-error';
import type { LocalFiles } from '../../lib/files/local-files';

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

/** Los archivos del disco, para el núcleo. */
export const nodeLocalFiles: LocalFiles = {
  exists: existsSync,
  permissions: filePermissions,
  readBytes: (path) => withFilePath(path, () => readFileSync(path)),
  readText: readTextFile,
};
