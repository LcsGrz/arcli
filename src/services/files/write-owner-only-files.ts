import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { AppError } from '../../lib/errors/app-error';
import { describeFileError, errorText } from '../../lib/files/file-error';

/** Un archivo para escribir: el nombre adentro de la carpeta y lo que lleva. */
export interface OwnerOnlyFile {
  readonly data: Uint8Array;
  readonly name: string;
}

export type OwnerOnlyFilesResult =
  | { readonly existing: readonly string[]; readonly kind: 'exists' }
  | {
      readonly kind: 'written';
      /**
       * Los anteriores que no se pudieron borrar después de poner los nuevos (`….anterior-<hex>`): quedan de más, pero
       * lo escrito está bien.
       */
      readonly leftovers: readonly string[];
      readonly paths: readonly string[];
    };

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
 *
 * `confirm` corre con los nuevos puestos y los apartados todavía ahí, para lo que tiene que cambiar junto con ellos (la
 * config que los usa): si falla, también vuelve todo atrás.
 */
export function writeOwnerOnlyFiles(
  folder: string,
  files: readonly OwnerOnlyFile[],
  { confirm, replace }: { readonly confirm?: () => void; readonly replace: boolean },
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

    confirm?.();
  } catch (error) {
    const stranded = rollBack(targets);

    throw withStranded(error, stranded);
  }

  // Los nuevos ya están: un anterior que no se puede borrar no hace fallar la escritura.
  const leftovers = targets.flatMap(({ previous }) => {
    if (!previous) return [];

    try {
      rmSync(previous, { force: true });

      return [];
    } catch {
      return [previous];
    }
  });

  return { kind: 'written', leftovers, paths: targets.map(({ path }) => path) };
}

/**
 * Deja todo como estaba: devuelve cada apartado encima del nuevo (sin borrar antes, así nunca queda sin ninguno), saca
 * los nuevos que no tenían anterior y los temporales. Lo que falle, sigue; devuelve los anteriores que no se pudieron
 * devolver.
 */
function rollBack(targets: readonly Target[]): string[] {
  const stranded: string[] = [];

  for (const target of targets) {
    const { previous } = target;

    if (previous && existsSync(previous)) {
      if (!attempt(() => renameSync(previous, target.path))) {
        stranded.push(previous);
      }
    } else if (target.placed) {
      attempt(() => rmSync(target.path, { force: true }));
    }

    attempt(() => rmSync(target.temporary, { force: true }));
  }

  return stranded;
}

/**
 * El error de la escritura. Si además quedó un anterior sin devolver, un `AppError` propio que dice dónde (en el texto
 * y en `detalles.ruta`) y cómo recuperarlo: el error de Node lo traduce `describeFileError`, que no tiene lugar para eso.
 */
function withStranded(error: unknown, stranded: readonly string[]): unknown {
  const [first] = stranded;

  if (first === undefined) {
    return error;
  }

  const reason = describeFileError(error);
  const original = (path: string) => basename(path).replace(/\.anterior-[0-9a-f]+$/, '');

  return new AppError(
    `${reason?.message ?? errorText(error)} No se pudo volver al archivo anterior: quedó en ${stranded.join(' y ')}.`,
    {
      cause: error,
      code: 'UNEXPECTED_ERROR',
      details: { path: first },
      suggestion:
        `Para recuperarlo, renombralo a ${stranded.map(original).join(' y ')}. ${reason?.suggestion ?? ''}`.trim(),
    },
  );
}

/** Si se pudo. Lo que no se pudo deshacer queda como está; el error que se informa es el de la escritura. */
function attempt(action: () => void): boolean {
  try {
    action();

    return true;
  } catch {
    return false;
  }
}
