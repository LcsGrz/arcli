import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { OwnerOnlyFile } from './write-owner-only-files';

/** `falta`: no están todos, y los que están son iguales. `distinto`: alguno dice otra cosa, y escribir lo pisaría. */
export type FileState = 'distinto' | 'falta' | 'igual';

/** Cómo están esos archivos en la carpeta, comparados con lo que se iba a escribir. */
export function fileStateOf(folder: string, files: readonly OwnerOnlyFile[]): FileState {
  const saved = files.map(({ data, name }) => {
    const path = join(folder, name);

    return existsSync(path) ? readFileSync(path).equals(data) : undefined;
  });

  if (saved.includes(false)) {
    return 'distinto';
  }

  return saved.includes(undefined) ? 'falta' : 'igual';
}
