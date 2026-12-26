import { alignCells, formatTableRows, listingPanel } from '../../ui/components';
import { padEndVisible, panelContentWidth, uiSymbol, visibleWidth, wrapPlainText } from '../../ui/primitives';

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

/** Un comprobante de la tabla: número, fecha, qué es o a quién (`detail`) y total. */
export interface VoucherTableRow {
  /** Una línea más debajo de la fila, con sangría, como el estado de una FCE. */
  readonly below?: string;
  readonly date: string;
  readonly detail: string;
  readonly number: string;
  readonly total: string;
}

/** Uno del que solo se sabe el número: lo que se dice de él va en vez de las otras columnas. */
export interface VoucherTableNote {
  readonly notes: readonly string[];
  readonly number: string;
}

const NUMBER_TITLE = 'Número';
/** Lo mínimo que se deja a la columna de `detail` antes de pasar a dos líneas por comprobante. */
const MIN_DETAIL_WIDTH = 12;
const GAP = '  ';
/** La sangría de la segunda línea de un comprobante, en la tabla partida en dos. */
const STACKED_INDENT = '  ';

function isNote(row: VoucherTableNote | VoucherTableRow): row is VoucherTableNote {
  return 'notes' in row;
}

/**
 * Las líneas de una tabla de comprobantes, la de `ultimos` y la de `clientes ver`: Número, Fecha, `detailTitle` y Total
 * (a la derecha), sin estirar. Si no entra a lo ancho, primero se recorta `detail` con `…` (un nombre largo no rompe la
 * tabla); si ni así entra, cada comprobante va en dos líneas, el número y la fecha, y debajo `detail` (recortado si
 * hace falta, para no partir el total) y el total (docs/design-system.md, "Tablas que no entran a lo ancho"). Un `VoucherTableNote` ocupa las columnas que siguen al
 * número y, si no entra, se parte debajo de sí mismo sin cambiar el resto; sin ninguno legible, no hay encabezado.
 */
export function formatVoucherTableLines(
  rows: ReadonlyArray<VoucherTableNote | VoucherTableRow>,
  detailTitle: string,
): string[] {
  const width = panelContentWidth('wide');
  const readable = rows.filter((row): row is VoucherTableRow => !isNote(row));
  const numberWidth = Math.max(visibleWidth(NUMBER_TITLE), ...rows.map((row) => visibleWidth(row.number)));
  const fixed =
    readable.length === 0
      ? numberWidth + GAP.length
      : numberWidth +
        Math.max(visibleWidth('Fecha'), ...readable.map((row) => visibleWidth(row.date))) +
        Math.max(visibleWidth('Total'), ...readable.map((row) => visibleWidth(row.total))) +
        3 * GAP.length;
  const detailRoom = width - fixed;
  const minDetail = Math.max(visibleWidth(detailTitle), MIN_DETAIL_WIDTH);
  const separator = ` ${uiSymbol('separator')} `;
  const belowLines = ({ below }: VoucherTableRow) =>
    below === undefined
      ? []
      : wrapPlainText(below, width - STACKED_INDENT.length).map((line) => `${STACKED_INDENT}${line}`);

  if (detailRoom < minDetail) {
    return rows.flatMap((row, index) => [
      ...(index > 0 ? [''] : []),
      ...(isNote(row)
        ? [row.number, ...row.notes.map((note) => `  ${note}`)]
        : [
            `${row.number}${separator}${row.date}`,
            `${STACKED_INDENT}${alignCells([[row.detail, row.total]], { gap: separator, shrink: 0, width: width - STACKED_INDENT.length })[0] ?? ''}`,
            ...belowLines(row),
          ]),
    ]);
  }

  const { header, rows: lines } = formatTableRows(
    [NUMBER_TITLE, 'Fecha', detailTitle, 'Total'],
    readable.map((row) => [row.number, row.date, row.detail, row.total]),
    { align: ['start', 'start', 'start', 'end'], shrink: 2, width },
  );
  const noteRoom = width - numberWidth - GAP.length;
  const indent = ' '.repeat(numberWidth + GAP.length);
  const noteLines = (row: VoucherTableNote) => {
    const joined = row.notes.join(separator);
    const parts =
      visibleWidth(joined) <= noteRoom ? [joined] : row.notes.flatMap((note) => wrapPlainText(note, noteRoom));

    return parts.map((part, index) =>
      index === 0 ? `${padEndVisible(row.number, numberWidth)}${GAP}${part}` : `${indent}${part}`,
    );
  };
  let next = 0;

  return [
    ...(readable.length > 0 ? [header] : []),
    ...rows.flatMap((row) => (isNote(row) ? noteLines(row) : [lines[next++] ?? '', ...belowLines(row)])),
  ];
}

const UNREADABLE_TEXT = 'No se pudieron leer sus datos';

function isUnreadableRow(row: VoucherListRow): row is Extract<VoucherListRow, { readonly unreadable: true }> {
  return 'unreadable' in row;
}

/**
 * Las filas de `ultimos`, A, B, C y E, en la tabla de comprobantes con el receptor; el CAE, afuera (`consultar`). El que
 * no se pudo leer va en su lugar con su texto y su CAE, lo único que se sabe de él además del número.
 */
function formatVoucherListLines(rows: readonly VoucherListRow[]): string[] {
  return formatVoucherTableLines(
    rows.map((row) =>
      isUnreadableRow(row)
        ? { notes: [UNREADABLE_TEXT, `CAE ${row.cae}`], number: row.number }
        : { date: row.date, detail: row.receiver, number: row.number, total: row.total },
    ),
    'Receptor',
  );
}

/** Lo que muestra `ultimos` de una lista, A, B, C o E. */
export interface VoucherListing {
  /** El tipo para `consultar`, si no es el atajo (`voucherCommandType`). */
  readonly commandType?: string;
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
  const type = listing.commandType ?? voucherKind.shortcut;
  const detail = rows.some((row) => !isUnreadableRow(row))
    ? [`El detalle de uno, con su CAE: \`arcli consultar ${type} <número> --pv ${pointOfSale}\`.`]
    : [];

  return listingPanel(title, formatVoucherListLines(rows), { legend: [...legend, ...detail] });
}
