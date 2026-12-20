import { colorize } from '../primitives/text';

import { moreHint } from './moreHint';

export interface ScrollWindow {
  /** Primera fila visible. */
  readonly start: number;
  /** Fila siguiente a la ultima visible. */
  readonly end: number;
  /** Si la lista no entra en la pagina y se desplaza. */
  readonly scrolls: boolean;
}

/**
 * Las filas visibles de una lista de `total` filas de una linea, con la marcada en el medio de la pagina mientras se
 * pueda y pegada al borde cerca del principio o del final, como `usePagination` de @inquirer sin `loop`.
 */
export function scrollWindow(total: number, active: number, pageSize: number): ScrollWindow {
  if (total <= pageSize) {
    return { end: total, scrolls: false, start: 0 };
  }

  const start = Math.min(Math.max(0, active - Math.floor(pageSize / 2)), total - pageSize);

  return { end: start + pageSize, scrolls: true, start };
}

/**
 * Las `rows` de la pagina entre los avisos de arriba y abajo, que solo salen si la lista se desplaza (`window.scrolls`).
 * `above` y `below` son cuantas opciones quedan fuera de cada lado.
 */
export function withScrollHints(
  window: ScrollWindow,
  hidden: { readonly above: number; readonly below: number },
  rows: readonly string[],
): string[] {
  return [
    ...(window.scrolls ? [scrollHint('above', hidden.above)] : []),
    ...rows,
    ...(window.scrolls ? [scrollHint('below', hidden.below)] : []),
  ];
}

/**
 * La linea que avisa cuantas opciones quedan fuera de la pagina, arriba ("↑ 3 más") o abajo ("↓ 12 más"). Sin
 * opciones ocultas de ese lado, una linea en blanco: asi la lista no salta al empezar a desplazarse.
 */
export function scrollHint(direction: 'above' | 'below', hidden: number): string {
  if (hidden <= 0) {
    return ' ';
  }

  return colorize(`  ${moreHint(direction, { hidden, text: 'más' })}`, 'muted');
}
