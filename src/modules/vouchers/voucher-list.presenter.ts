import { formatTableRows, listingPanel } from '../../ui/components';
import { bold, padEndVisible, panelContentWidth, uiSymbol, visibleWidth } from '../../ui/primitives';

/*
 * La pantalla de `ultimos` (A, B, C y E), elegida en la galería el 4/12: una tabla con Número, Fecha, Receptor y Total,
 * el CAE afuera (con el `consultar` que lo muestra) y, si se trajo algo de ARCA, cuántos se guardaron.
 */

/** Las columnas de una fila del selector del modo interactivo. */
export interface VoucherPickerColumns {
  readonly cae: string;
  readonly date: string;
  readonly number: string;
  readonly receiver: string;
  readonly total: string;
}

/**
 * La leyenda de `ultimos` y de Mis comprobantes: cuántos se trajeron de ARCA y quedaron guardados en esta computadora
 * (`savedFromArca` de la consulta). Si todo salió de lo guardado, o no se guardó nada, sin leyenda.
 */
export function originsLegend(savedFromArca: number): string[] {
  if (savedFromArca <= 0) {
    return [];
  }

  return savedFromArca === 1
    ? ['1 traído de ARCA y guardado en esta computadora']
    : [`${savedFromArca} traídos de ARCA y guardados en esta computadora`];
}

/** Una fila de `ultimos`: las columnas de uno que se pudo leer o el número y el CAE de uno que no. */
export type VoucherListRow =
  VoucherPickerColumns | { readonly cae: string; readonly number: string; readonly unreadable: true };

const LIST_TITLES = ['Número', 'Fecha', 'Receptor', 'Total'];
const UNREADABLE_TEXT = 'No se pudieron leer sus datos';

function isUnreadableRow(row: VoucherListRow): row is Extract<VoucherListRow, { readonly unreadable: true }> {
  return 'unreadable' in row;
}

/**
 * Las filas de `ultimos`, A, B, C y E: una tabla con Número, Fecha, Receptor y Total (a la derecha), sin estirar; el
 * CAE, afuera (`consultar`). El que no se pudo leer ocupa con su texto y su CAE (lo único que se sabe, además del
 * número) las columnas que siguen al número. Si la tabla no entra a lo ancho, cada comprobante va en dos líneas: el
 * número y la fecha, y debajo el receptor y el total (docs/design-system.md, "Tablas que no entran a lo ancho").
 */
function formatVoucherListLines(rows: readonly VoucherListRow[]): string[] {
  const readable = rows.filter((row): row is VoucherPickerColumns => !isUnreadableRow(row));
  const { header, rows: lines } = formatTableRows(
    LIST_TITLES,
    readable.map((row) => [row.number, row.date, row.receiver, row.total]),
    { align: ['start', 'start', 'start', 'end'] },
  );
  const separator = ` ${uiSymbol('separator')} `;
  const numberWidth = Math.max(visibleWidth(LIST_TITLES[0] ?? ''), ...rows.map((row) => visibleWidth(row.number)));
  let next = 0;
  const table = [
    bold(header),
    ...rows.map((row) =>
      isUnreadableRow(row)
        ? `${padEndVisible(row.number, numberWidth)}  ${UNREADABLE_TEXT}${separator}CAE ${row.cae}`
        : (lines[next++] ?? ''),
    ),
  ];

  if (table.every((line) => visibleWidth(line) <= panelContentWidth('wide'))) {
    return table;
  }

  return rows.flatMap((row, index) => [
    ...(index > 0 ? [''] : []),
    ...(isUnreadableRow(row)
      ? [row.number, `  ${UNREADABLE_TEXT}`, `  CAE ${row.cae}`]
      : [`${row.number}${separator}${row.date}`, `  ${row.receiver}${separator}${row.total}`]),
  ]);
}

/** Lo que muestra `ultimos` de una lista, A, B, C o E. */
export interface VoucherListing {
  readonly pointOfSale: number;
  readonly rows: readonly VoucherListRow[];
  readonly voucherKind: { readonly shortcut: string };
  readonly title: string;
}

/**
 * El panel de `ultimos`: la tabla y, debajo, `legend` (de dónde salieron) y cómo ver el detalle de uno, con su CAE,
 * que no entra en la tabla.
 */
export function formatVoucherListingPanel(listing: VoucherListing, legend: readonly string[] = []): string {
  const { pointOfSale, rows, title, voucherKind } = listing;
  const detail = rows.some((row) => !isUnreadableRow(row))
    ? [`El detalle de uno, con su CAE: \`arcli consultar ${voucherKind.shortcut} <número> --pv ${pointOfSale}\`.`]
    : [];

  return listingPanel(title, formatVoucherListLines(rows), { legend: [...legend, ...detail] });
}
