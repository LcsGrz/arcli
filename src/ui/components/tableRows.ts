import { bold, padEndVisible, padStartVisible, visibleWidth } from '../primitives/text';

/** Cómo se alinea cada columna: `end` a la derecha (los importes); el resto, a la izquierda. */
export type TableColumnAlign = 'end' | 'start';

/**
 * Filas alineadas en columnas con su encabezado, separadas por dos espacios: cada columna tan ancha como su texto mas
 * largo (sin contar colores), salvo la ultima alineada a la izquierda, que va sin rellenar. Una columna con `align`
 * `end` (un total) se alinea a la derecha, con su titulo. El encabezado va en negrita: quien lo usa no se lo pone.
 * Las usan las tablas de ARCA, `ultimos` y las listas que se filtran del asistente (paises y CUIT de paises de la E).
 */
export function formatTableRows(
  titles: readonly string[],
  cells: ReadonlyArray<readonly string[]>,
  { align = [] }: { readonly align?: readonly TableColumnAlign[] } = {},
): { readonly header: string; readonly rows: string[] } {
  const widths = titles.map((title, column) =>
    Math.max(visibleWidth(title), ...cells.map((row) => visibleWidth(row[column] ?? ''))),
  );
  const line = (row: readonly string[]) =>
    row
      .map((cell, column) => {
        const width = widths[column] ?? 0;

        if (align[column] === 'end') {
          return padStartVisible(cell, width);
        }

        return column === row.length - 1 ? cell : padEndVisible(cell, width);
      })
      .join('  ')
      .trimEnd();

  return { header: bold(line(titles)), rows: cells.map(line) };
}
