import { isAbsolute, relative } from 'node:path';

/*
 * Los textos que comparten las salidas de los comandos que escriben archivos (`libro-iva`, `comprobantes`).
 */

/** Adentro de la carpeta actual, desde ahí: `./libro-iva-…`; si no, la ruta entera. */
export function displayPath(path: string): string {
  const fromHere = relative(process.cwd(), path);

  return fromHere && !fromHere.startsWith('..') && !isAbsolute(fromHere) ? `./${fromHere}` : path;
}

/** `1 comprobante`, `3 comprobantes`. */
export function plural(count: number, singular: string, many: string): string {
  return `${count} ${count === 1 ? singular : many}`;
}
