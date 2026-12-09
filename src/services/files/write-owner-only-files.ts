import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Un archivo para escribir: el nombre adentro de la carpeta y lo que lleva. */
export interface OwnerOnlyFile {
  readonly data: Uint8Array;
  readonly name: string;
}

export type OwnerOnlyFilesResult =
  | { readonly existing: readonly string[]; readonly kind: 'exists' }
  | { readonly kind: 'written'; readonly paths: readonly string[] };

/**
 * Escribe varios archivos en una carpeta, solo para el dueño (0600, como la base: tienen datos de clientes). La carpeta
 * se crea si falta (0700). Si alguno ya está y no se pidió reemplazar, no toca nada y dice cuáles. Cada archivo se
 * escribe en un temporal de la misma carpeta y se renombra: uno a medio escribir nunca queda con el nombre final.
 */
export function writeOwnerOnlyFiles(
  folder: string,
  files: readonly OwnerOnlyFile[],
  { replace }: { readonly replace: boolean },
): OwnerOnlyFilesResult {
  const targets = files.map(({ data, name }) => ({ data, path: join(folder, name) }));
  const paths = targets.map(({ path }) => path);
  const existing = paths.filter((path) => existsSync(path));

  if (existing.length > 0 && !replace) {
    return { existing, kind: 'exists' };
  }

  mkdirSync(folder, { mode: 0o700, recursive: true });

  for (const { data, path } of targets) {
    const temporary = `${path}.tmp-${randomBytes(4).toString('hex')}`;

    try {
      writeFileSync(temporary, data, { flag: 'wx', mode: 0o600 });
      // Con una umask rara, `mode` puede quedar distinto: se fija igual.
      chmodSync(temporary, 0o600);
      renameSync(temporary, path);
    } catch (error) {
      rmSync(temporary, { force: true });

      throw error;
    }
  }

  return { kind: 'written', paths };
}
