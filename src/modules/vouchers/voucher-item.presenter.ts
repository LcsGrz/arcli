import {
  padEndVisible,
  padStartVisible,
  panelContentWidth,
  stacksAtColumn,
  visibleWidth,
  wrapPlainText,
} from '../../ui/primitives';
import { UI_THEME } from '../../ui/theme';

/** Un renglon del comprobante: la descripcion con cantidad y unidad, y su importe. */
export interface ItemLine {
  readonly amount: string;
  readonly description: string;
}

/** La sangria de un valor apilado debajo de su etiqueta (`wrapPanelLines`). */
const STACKED_VALUE_INDENT = '  ';

/** El ancho de la columna de importes: el del más largo de los ítems y de `amounts` (el total, en la E). */
export const itemAmountWidth = (rows: readonly ItemLine[], amounts: readonly string[] = []): number =>
  Math.max(0, ...amounts.map(visibleWidth), ...rows.map(({ amount }) => visibleWidth(amount)));

/**
 * Un renglon por item, con la cantidad y la unidad en la descripcion y el importe en la columna de valores del
 * comprobante, alineado a la derecha (`amountWidth`). La descripcion va en la columna de las etiquetas (`labelWidth`) y,
 * si es larga, se parte dentro de ella. Si las filas del comprobante ya se apilan en esta terminal, cada item va como
 * ellas: la descripcion arriba y el importe debajo, con sangria.
 */
export function formatItemLines(
  rows: readonly ItemLine[],
  { amountWidth, labelWidth }: { amountWidth: number; labelWidth: number },
): string[] {
  const width = panelContentWidth('ticket');
  const gap = ' '.repeat(UI_THEME.table.gap);

  if (stacksAtColumn(labelWidth + gap.length, width)) {
    // Como las filas apiladas del panel: la descripcion arriba y el importe debajo, con la sangria de los valores.
    return rows.flatMap((row) => [...wrapPlainText(row.description, width), `${STACKED_VALUE_INDENT}${row.amount}`]);
  }

  return rows.flatMap((row) => {
    const [first = '', ...rest] = wrapPlainText(row.description, labelWidth);

    return [`${padEndVisible(first, labelWidth)}${gap}${padStartVisible(row.amount, amountWidth)}`, ...rest];
  });
}
