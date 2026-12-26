import { formatIndexRuns } from './format-index-runs';
import { joinWithAnd } from './join-with-and';

/*
 * Cómo se nombra el lugar de un comprobante en un lote de `--cargar`: `#2` con un JSON y, con una planilla, la fila que ve
 * quien la abre. Los índices son desde 1 y `rows` es la fila de cada uno, en orden; sin ella no es una planilla.
 */

export type BatchRows = readonly number[] | undefined;

/** La fila de la planilla de ese lugar, si vino de una. */
export const rowOf = (index: number, rows: BatchRows): number | undefined => rows?.[index - 1];

/** `#2` o `fila 5`, solo: el comienzo de una línea. */
export function placeLabel(index: number, rows: BatchRows): string {
  const row = rowOf(index, rows);

  return row === undefined ? `#${index}` : `fila ${row}`;
}

/** `#2` o `de la fila 5`, después de "el" o "el comprobante". */
export function ofPlace(index: number, rows: BatchRows): string {
  return rowOf(index, rows) === undefined ? placeLabel(index, rows) : `de la ${placeLabel(index, rows)}`;
}

/** `#1, #2 y #5 a #8`, o `las filas 2, 3 y 6 a 9`. */
export function placeList(
  indexes: readonly number[],
  rows: BatchRows,
  join: (labels: readonly string[]) => string = joinWithAnd,
): string {
  const [first] = indexes;

  if (!rows || first === undefined) {
    return join(formatIndexRuns(indexes));
  }

  return indexes.length === 1
    ? `la ${placeLabel(first, rows)}`
    : `las filas ${join(formatIndexRuns(placeNumbers(indexes, rows), ''))}`;
}

/** Los números que se nombran: los índices o sus filas. */
const placeNumbers = (indexes: readonly number[], rows: BatchRows): number[] =>
  indexes.map((index) => rowOf(index, rows) ?? index);

/** Si alguno quedó adentro de un rango, y hace falta decir cuántos son. */
export const hasPlaceRange = (indexes: readonly number[], rows: BatchRows): boolean =>
  formatIndexRuns(placeNumbers(indexes, rows)).length < indexes.length;
