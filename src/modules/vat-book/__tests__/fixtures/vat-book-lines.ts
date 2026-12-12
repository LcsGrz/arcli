/*
 * Leer los archivos del Libro IVA en los tests: las líneas en bytes y los campos de ancho fijo por su posición.
 */

/** Las líneas del archivo en bytes, sin el CRLF; tira si el archivo no termina en CRLF. */
export function byteLines(file: Buffer): Buffer[] {
  const result: Buffer[] = [];
  let start = 0;

  for (let index = 0; index < file.length - 1; index += 1) {
    if (file[index] === 0x0d && file[index + 1] === 0x0a) {
      result.push(file.subarray(start, index));
      start = index + 2;
      index += 1;
    }
  }

  if (start !== file.length) {
    throw new Error('El archivo no termina en CRLF.');
  }

  return result;
}

/** Un campo de la línea por sus posiciones del diseño de registro (desde 1, las dos incluidas), en Latin-1. */
export function field(line: Buffer, from: number, to: number): string {
  return line.toString('latin1', from - 1, to);
}
