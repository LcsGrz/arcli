/*
 * Los dos bloques con que se arma cualquier ayuda de ARCLI: el título con su cuerpo y la lista de renglones.
 */

/** Un bloque de la ayuda: el título y su cuerpo. También lo usa la de `arcli clientes`. */
export function section(title: string, body: string): string {
  return [title, body].join('\n');
}

export function compactList(values: readonly string[]): string {
  return values.map((value) => `  - ${value}`).join('\n');
}
