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

interface Target {
  readonly data: Uint8Array;
  readonly path: string;
  readonly temporary: string;
  /** Donde quedó el que había, mientras se cambian los dos; sin uno antes, no está. */
  previous?: string;
  placed: boolean;
}

/**
 * Escribe varios archivos en una carpeta como un juego: quedan todos los nuevos o todos como estaban. Son solo para el
 * dueño (0600, como la base: tienen datos de clientes), y la carpeta se crea si falta (0700). Si alguno ya está y no se
 * pidió reemplazar, no toca nada y dice cuáles.
 *
 * Primero escribe todos en temporales de la misma carpeta (un disco lleno corta acá, sin tocar nada). Después aparta
 * los que había y pone los nuevos; si un cambio falla (en Windows, un archivo abierto en otro programa da `EPERM` o
 * `EBUSY`), saca los nuevos ya puestos y devuelve los apartados antes de tirar el error.
 */
export function writeOwnerOnlyFiles(
  folder: string,
  files: readonly OwnerOnlyFile[],
  { replace }: { readonly replace: boolean },
): OwnerOnlyFilesResult {
  const suffix = randomBytes(4).toString('hex');
  const targets: Target[] = files.map(({ data, name }) => ({
    data,
    path: join(folder, name),
    placed: false,
    temporary: join(folder, `${name}.tmp-${suffix}`),
  }));
  const existing = targets.filter(({ path }) => existsSync(path)).map(({ path }) => path);

  if (existing.length > 0 && !replace) {
    return { existing, kind: 'exists' };
  }

  mkdirSync(folder, { mode: 0o700, recursive: true });

  try {
    for (const target of targets) {
      writeFileSync(target.temporary, target.data, { flag: 'wx', mode: 0o600 });
      // Con una umask rara, `mode` puede quedar distinto: se fija igual.
      chmodSync(target.temporary, 0o600);
    }

    for (const target of targets) {
      if (existsSync(target.path)) {
        target.previous = `${target.path}.anterior-${suffix}`;
        renameSync(target.path, target.previous);
      }

      renameSync(target.temporary, target.path);
      target.placed = true;
    }
  } catch (error) {
    rollBack(targets);

    throw error;
  }

  for (const { previous } of targets) {
    if (previous) {
      rmSync(previous, { force: true });
    }
  }

  return { kind: 'written', paths: targets.map(({ path }) => path) };
}

/** Deja todo como estaba: saca los nuevos puestos y los temporales, y devuelve los apartados. Lo que falle, sigue. */
function rollBack(targets: readonly Target[]): void {
  for (const target of targets) {
    attempt(() => {
      if (target.placed) {
        rmSync(target.path, { force: true });
      }
    });
    attempt(() => {
      if (target.previous && existsSync(target.previous)) {
        renameSync(target.previous, target.path);
      }
    });
    attempt(() => rmSync(target.temporary, { force: true }));
  }
}

function attempt(action: () => void): void {
  try {
    action();
  } catch {
    // Lo que no se pudo deshacer queda como está; el error que se informa es el de la escritura.
  }
}
