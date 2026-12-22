import { existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/**
 * El plugin de PDF de antes de la 2.9: `@arcasdk/pdf` y su navegador, en la carpeta de datos. ARCLI ya no lo usa: solo
 * dice cuánto ocupa y lo borra.
 */
export interface OldPdfPlugin {
  /** Lo que ocupa; sin definir si no está. */
  readonly bytes?: number;
  readonly path: string;
}

/** La carpeta y las que podía dejar una reinstalación cortada. */
const foldersOf = (path: string): string[] => [path, `${path}.nuevo`, `${path}.anterior`];

/** Lo que no se puede leer cuenta cero: el tamaño es un dato para decidir, no un control. */
function sizeOf(path: string): number {
  try {
    const stats = lstatSync(path);

    return stats.isDirectory()
      ? readdirSync(path).reduce((total, name) => total + sizeOf(join(path, name)), 0)
      : stats.size;
  } catch {
    return 0;
  }
}

/** Si quedó algo, sin medirlo: son miles de archivos. */
export const hasOldPdfPlugin = (path: string): boolean => foldersOf(path).some((folder) => existsSync(folder));

export function readOldPdfPlugin(path: string): OldPdfPlugin {
  const folders = foldersOf(path).filter((folder) => existsSync(folder));

  return folders.length > 0 ? { bytes: folders.reduce((total, folder) => total + sizeOf(folder), 0), path } : { path };
}

export function removeOldPdfPlugin(path: string): void {
  for (const folder of foldersOf(path)) {
    rmSync(folder, { force: true, recursive: true });
  }
}
