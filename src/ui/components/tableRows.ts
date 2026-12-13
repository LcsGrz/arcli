import { uiSymbol } from '../primitives/symbols';
import { bold, padEndVisible, padStartVisible, truncateVisible, visibleWidth } from '../primitives/text';

/** Cómo se alinea cada columna: `end` a la derecha (los importes); el resto, a la izquierda. */
type TableColumnAlign = 'end' | 'start';

/** Cómo se alinean las celdas de `alignCells`. */
export interface AlignCellsOptions {
  readonly align?: readonly TableColumnAlign[];
  /** Lo que va entre columnas: dos espacios en una tabla, ` · ` en las filas de un selector. */
  readonly gap?: string;
  /** La columna que se recorta con `…` para que la fila entre en `width`, como el nombre del receptor. */
  readonly shrink?: number;
  /** Con `width`, reparte lo que sobra a los dos lados de cada `gap` para que las filas lleguen a `width`. */
  readonly stretch?: boolean;
  /** Las columnas visibles que ocupa como mucho una fila. */
  readonly width?: number;
}

const TABLE_GAP = '  ';

/**
 * Reparte `extra` espacios entre `count` separadores, a los dos lados de `gap`: ` · ` pasa a `  ·  `, y así. Los
 * primeros se llevan el sobrante de la división.
 */
function widenGaps(gap: string, count: number, extra: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const spaces = Math.floor(extra / count) + (index < extra % count ? 1 : 0);
    const left = Math.floor(spaces / 2);

    return `${' '.repeat(left)}${gap}${' '.repeat(spaces - left)}`;
  });
}

/**
 * Las filas en columnas alineadas, medidas en columnas visibles (`visibleWidth`: un carácter chino ocupa dos, una tilde
 * NFD ninguna, los colores nada). Cada columna mide lo que su celda más ancha; la última de cada fila alineada a la
 * izquierda va sin rellenar, y una celda vacía al final de una fila no deja separador (una columna vacía en todas, no
 * ocupa lugar). Con `width`, si no entran, primero se recorta la columna `shrink` con `…`, y lo que igual no entra se
 * recorta al final de la fila: ninguna pasa de `width`. La función de filas de `formatTableRows` y de los selectores
 * de comprobantes del asistente.
 */
export function alignCells(
  rows: ReadonlyArray<readonly string[]>,
  { align = [], gap = TABLE_GAP, shrink, stretch = false, width }: AlignCellsOptions = {},
): string[] {
  const columns = Math.max(0, ...rows.map((row) => row.length));
  const columnWidths = (cells: ReadonlyArray<readonly string[]>) =>
    Array.from({ length: columns }, (_, column) => Math.max(0, ...cells.map((row) => visibleWidth(row[column] ?? ''))));
  let fitted = rows;
  let widths = columnWidths(fitted);
  const shown = widths.flatMap((columnWidth, column) => (columnWidth > 0 ? [column] : []));
  const gapWidth = visibleWidth(gap);
  const natural = () =>
    shown.reduce((sum, column) => sum + (widths[column] ?? 0), 0) + gapWidth * Math.max(0, shown.length - 1);
  const ellipsis = uiSymbol('ellipsis');
  const shrinkWidth = shrink === undefined ? 0 : (widths[shrink] ?? 0);

  if (width !== undefined && shrink !== undefined && shrinkWidth > 0 && natural() > width) {
    // Al menos una letra y el `…`: si ni así entra, se recorta al final de la fila.
    const room = Math.max(width - (natural() - shrinkWidth), visibleWidth(ellipsis) + 1);

    fitted = rows.map((row) =>
      row.map((cell, column) => (column === shrink ? truncateVisible(cell, room, ellipsis) : cell)),
    );
    // Lo recortado pierde el espacio del final: la columna mide lo que quedó.
    widths = columnWidths(fitted);
  }

  const extra = stretch && width !== undefined ? Math.max(0, width - natural()) : 0;
  const gaps = widenGaps(gap, Math.max(1, shown.length - 1), extra);

  return fitted.map((row) => {
    const cells = shown.filter((column) => column < row.length);

    while (cells.length > 1 && !row[cells[cells.length - 1] ?? 0]) {
      cells.pop();
    }

    const line = cells
      .map((column, index) => {
        const columnWidth = widths[column] ?? 0;
        const cell = row[column] ?? '';
        const padded =
          align[column] === 'end'
            ? padStartVisible(cell, columnWidth)
            : index === cells.length - 1
              ? cell
              : padEndVisible(cell, columnWidth);

        return index === 0 ? padded : `${gaps[index - 1] ?? gap}${padded}`;
      })
      .join('')
      .trimEnd();

    return width !== undefined ? truncateVisible(line, width, ellipsis) : line;
  });
}

/**
 * Filas alineadas en columnas con su encabezado, separadas por dos espacios: cada columna tan ancha como su texto mas
 * largo (sin contar colores), salvo la ultima alineada a la izquierda, que va sin rellenar. Una columna con `align`
 * `end` (un total) se alinea a la derecha, con su titulo. Con `width` y `shrink`, la columna `shrink` se recorta con
 * `…` para que la fila entre (`alignCells`). El encabezado va en negrita: quien lo usa no se lo pone.
 * Las usan las tablas de ARCA, `ultimos` y las listas que se filtran del asistente (paises y CUIT de paises de la E).
 */
export function formatTableRows(
  titles: readonly string[],
  cells: ReadonlyArray<readonly string[]>,
  options: Pick<AlignCellsOptions, 'align' | 'shrink' | 'width'> = {},
): { readonly header: string; readonly rows: string[] } {
  const [header = '', ...rows] = alignCells([titles, ...cells], options);

  return { header: bold(header), rows };
}
