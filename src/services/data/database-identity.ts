import { statSync } from 'node:fs';

import { LocalDataError } from '../../modules/local-data/local-data-error';

/**
 * Qué archivo es la base y si otro proceso lo cambió entre que se miró y se abrió (ARQ-29, ARQ-32): la identidad del
 * archivo y la regla de volver a mirarlo. Lo usan abrir (database-file.ts) y apartar (set-aside.ts).
 */

/** El tamaño de página más chico: una base de SQLite nunca pesa menos. */
export const SQLITE_MIN_SIZE = 512;

/** Cuántas veces se vuelve a mirar una base que otro movió entre que se miró y se abrió. */
export const VANISHED_ATTEMPTS = 3;

/**
 * Qué archivo está en esa ruta (dispositivo, inodo y fecha de creación); `undefined` si ninguno. Con `bigint`: en
 * Windows el inodo es el File ID de NTFS (número de secuencia en los 16 bits altos), que pasa de 2^53 en un disco
 * usado, y como `number` dos archivos vecinos dan el mismo (ARQ-29, CI de #319). La fecha de creación no los distingue
 * ahí: NTFS le pone al archivo nuevo la del que estaba en esa ruta (file system tunneling).
 */
export function fileIdentity(file: string): string | undefined {
  try {
    const { birthtimeNs, dev, ino } = statSync(file, { bigint: true });

    // Con la fecha de creación: en Linux el inodo de un archivo recién borrado se reusa enseguida (CI de #318).
    return `${dev}:${ino}:${birthtimeNs}`;
  } catch {
    return undefined;
  }
}

/**
 * No se pudo abrir porque el archivo ya no es el que se miró: otro proceso lo movió en el medio (apartó la dañada o
 * restauró una copia). Se vuelve a mirar y vale la que puso el otro (crear espera su turno). En una ruta UNC de
 * Windows, que se abre sin `mustExist`, SQLite crea en ese hueco un archivo vacío y lo que se ve es `mismatch` sobre un
 * archivo nuevo de menos de 512 bytes: también se vuelve a mirar (esa carrera en UNC no está probada).
 *
 * Sin `before` (ARQ-32, CI de #328): se vio que estaba y, al tomar su identidad, ya no; el otro todavía no puso la
 * nueva cuando falla el open (SQLITE_CANTOPEN). También es una base movida por otro: se vuelve a mirar y, sin base, se
 * espera su turno. Uno que no se puede abrir de verdad (sin permiso, ruta larga) sale antes, al mirarla o al tomar su
 * identidad con el archivo ahí; si no, igual sale tras los intentos.
 */
export function vanished(error: unknown, file: string, before: string | undefined): boolean {
  if (!(error instanceof LocalDataError) || (before !== undefined && fileIdentity(file) === before)) {
    return false;
  }

  return error.reason === 'unavailable' || (error.reason === 'mismatch' && fileSize(file) < SQLITE_MIN_SIZE);
}

function fileSize(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}
