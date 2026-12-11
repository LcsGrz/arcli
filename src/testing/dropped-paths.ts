/**
 * Cómo pega una ruta la Terminal de macOS al arrastrar un archivo: cada espacio con una barra invertida delante, para
 * probar que `normalizeDroppedPath` la vuelve a la ruta de verdad. No escapa nada más: la Terminal tampoco.
 */
export function escapedLikeMacTerminal(path: string): string {
  return path.split(' ').join('\\ ');
}
