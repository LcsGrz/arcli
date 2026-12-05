import { uiSymbol } from '../primitives/symbols';
import { colorize, padEndVisible, truncateVisible, visibleWidth } from '../primitives/text';

/** Un punto de venta de la lista del asistente, con los textos ya armados (TUI-38). */
export interface SalesPointRowView {
  readonly number: number;
  /** El tipo de emision que informa ARCA (`CAE - RECE`): lo primero que se saca si la fila no entra. */
  readonly emissionType: string;
  /** Lo que sigue al tipo: el estado si no esta habilitado y, en la lista de la config, para que sirve. */
  readonly details: readonly string[];
  /** La nota del de la config, en gris. */
  readonly note?: string;
}

/** Lo que ocupa el cursor de la lista (`❯ `, `pointerRow`) antes de cada fila. */
const CURSOR_WIDTH = 2;

/**
 * Las filas de la lista de puntos de venta: `3   CAE - RECE · bloqueado`, con el numero alineado en su columna y la
 * nota al final. Con `columns` (el ancho de la terminal), una fila que no entra pierde primero el tipo de emision, que
 * es lo que menos dice, y si igual no entra, se recorta.
 */
export function formatSalesPointRows(rows: readonly SalesPointRowView[], columns?: number): string[] {
  const numberWidth = Math.max(0, ...rows.map((row) => visibleWidth(String(row.number))));
  const separator = ` ${uiSymbol('separator')} `;
  const room = columns === undefined ? Number.POSITIVE_INFINITY : columns - CURSOR_WIDTH;

  return rows.map((row) => {
    const note = row.note ? colorize(row.note, 'muted') : '';
    const labelWith = (details: readonly string[]) =>
      `${padEndVisible(String(row.number), numberWidth)}   ${[details.join(separator), note].filter(Boolean).join('  ')}`.trimEnd();
    const full = labelWith([row.emissionType, ...row.details]);
    const label = visibleWidth(full) <= room ? full : labelWith(row.details);

    return visibleWidth(label) <= room ? label : truncateVisible(label, room, uiSymbol('ellipsis'));
  });
}
