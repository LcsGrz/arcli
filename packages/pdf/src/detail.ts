import {
  type Align,
  BOLD,
  type Ctx,
  FONT,
  type FontRole,
  line,
  PX,
  useFont,
  wrapLines,
  writeSegments,
} from './context.js';
import {
  amountToWords,
  currencyIso,
  currencyName,
  currencySymbol,
  formatDecimal,
  formatMoney,
  formatUnitPrice,
  priceDecimals,
} from './format.js';
import type { PdfThemeTexts } from './theme.js';
import type { InvoicePdfData, InvoicePdfItem } from './types.js';

interface Column {
  readonly align: Align;
  /** El encabezado; si ninguna columna tiene, las filas van sin él. */
  readonly label?: string;
  readonly value: (item: InvoicePdfItem, index: number) => string;
  /** Fracción del ancho útil. */
  readonly width: number;
}

function bonusAmount(item: InvoicePdfItem): number {
  return item.importeBonificacion ?? item.precioUnitario * item.cantidad * ((item.bonificacion ?? 0) / 100);
}

/** "2,5 horas" */
function quantityText(item: InvoicePdfItem): string {
  return `${String(item.cantidad).replace('.', ',')} ${item.unidadMedida}`;
}

/** Las columnas del detalle de cada letra, como en la plantilla de `@arcasdk/pdf` 0.2.x. */
function columnsFor(data: InvoicePdfData, texts: PdfThemeTexts['columns']): readonly Column[] {
  const money = (value: number) => formatMoney(value, data);
  const quantity: Column = {
    align: 'left',
    label: texts.quantity,
    value: quantityText,
    width: 0.1,
  };
  const bonus = (percent: number, amount: number): Column[] => [
    { align: 'right', label: texts.bonusPercent, value: (item) => `${item.bonificacion ?? 0}%`, width: percent },
    // "$ Bonif.": el "$" es el de la moneda del comprobante.
    {
      align: 'right',
      label: texts.bonusAmount.replaceAll('$', () => currencySymbol(data)),
      value: (item) => money(bonusAmount(item)),
      width: amount,
    },
  ];

  switch (data.cbteLetra) {
    case 'A': {
      // Un precio con más de dos decimales necesita más lugar: sale del subtotal, que tiene de sobra.
      const extra = data.items.some((item) => priceDecimals(item.precioUnitario) > 2) ? 0.06 : 0;

      return [
        quantity,
        { align: 'left', label: texts.product, value: (item) => item.descripcion, width: 0.25 },
        {
          align: 'right',
          label: texts.unitPrice,
          value: (item) => formatUnitPrice(item.precioUnitario, data),
          width: 0.13 + extra,
        },
        ...bonus(0.08, 0.1),
        {
          align: 'right',
          label: texts.ivaPercent,
          value: (item) => (item.alicuotaIva === undefined ? '-' : `${item.alicuotaIva}%`),
          width: 0.08,
        },
        { align: 'right', label: texts.subtotalWithoutIva, value: (item) => money(item.subtotal), width: 0.26 - extra },
      ];
    }
    case 'E': {
      // Como la E de ARCA: cantidad y precio sin símbolo y con 6 decimales; el total del ítem, en la moneda.
      const iso = currencyIso(data);

      return [
        {
          align: 'left',
          label: texts.item,
          value: (item, index) => (item.codigo ?? String(index + 1)).padStart(4, '0'),
          width: 0.07,
        },
        { align: 'left', label: texts.description, value: (item) => item.descripcion, width: 0.33 },
        { align: 'right', label: texts.quantity, value: (item) => formatDecimal(item.cantidad, 6), width: 0.12 },
        { align: 'left', label: texts.unit, value: (item) => item.unidadMedida, width: 0.1 },
        {
          align: 'right',
          label: `${texts.unitPrice} (${iso})`,
          value: (item) => formatDecimal(item.precioUnitario, 6),
          width: 0.18,
        },
        { align: 'right', label: `${texts.total} (${iso})`, value: (item) => money(item.subtotal), width: 0.2 },
      ];
    }
    case 'C':
      return [
        quantity,
        { align: 'left', label: texts.product, value: (item) => item.descripcion, width: 0.3 },
        { align: 'right', label: texts.unitPrice, value: (item) => money(item.precioUnitario), width: 0.13 },
        ...bonus(0.08, 0.1),
        { align: 'right', label: texts.subtotal, value: (item) => money(item.subtotal), width: 0.29 },
      ];
    default:
      return [
        { ...quantity, width: 0.11 },
        { align: 'left', label: texts.product, value: (item) => item.descripcion, width: 0.29 },
        { align: 'right', label: texts.unitPrice, value: (item) => money(item.precioUnitario), width: 0.15 },
        ...bonus(0.09, 0.12),
        { align: 'right', label: texts.subtotal, value: (item) => money(item.subtotal), width: 0.24 },
      ];
  }
}

/** Los ítems de un recibo, sin encabezado: "Remera", "2 unidades × $ 15.000,00" y "$ 30.000,00". */
function receiptColumns(data: InvoicePdfData): readonly Column[] {
  return [
    { align: 'left', value: (item) => item.descripcion, width: 0.46 },
    {
      align: 'right',
      value: (item) => `${quantityText(item)} × ${formatMoney(item.precioUnitario, data)}`,
      width: 0.34,
    },
    { align: 'right', value: (item) => formatMoney(item.subtotal, data), width: 0.2 },
  ];
}

/** Los renglones de texto de cada celda de una fila. */
type RowLines = readonly (readonly string[])[];

/** La tabla del detalle, con las columnas de su letra. */
export function drawItems(ctx: Ctx, data: InvoicePdfData, y: number): number {
  return drawRows(ctx, data.items, columnsFor(data, ctx.theme.texts.columns), y);
}

/**
 * Una fila por ítem. No usa `doc.table` de PDFKit porque corta con "…" lo que no entra en una página. Una fila que
 * no entra en lo que queda pasa entera a la página siguiente; si es más alta que una página, sigue en las que hagan
 * falta. El encabezado, si hay, se repite en cada una. No se puede medir sin dibujar: nunca va en modo `dry`.
 */
function drawRows(ctx: Ctx, items: readonly InvoicePdfItem[], columns: readonly Column[], y: number): number {
  const { doc, page, theme } = ctx;
  const size = theme.sizes.table;
  const step = size * theme.lineHeight;
  const pad = { x: 4 * PX, y: 5 * PX };
  const widths = columns.map((column) => column.width * page.inner);
  const xs = widths.map((_, index) => page.left + widths.slice(0, index).reduce((sum, width) => sum + width, 0));
  const wrapRow = (texts: readonly string[], font: FontRole): RowLines =>
    texts.map((text, index) => wrapLines(ctx, text, { font, size, width: (widths[index] ?? 0) - 2 * pad.x }));
  const lineCount = (row: RowLines) => Math.max(...row.map((lines) => lines.length));
  const rowHeight = (row: RowLines) => lineCount(row) * step + 2 * pad.y;

  const drawCell = (lines: readonly string[], index: number, top: number, font: FontRole) => {
    const x = (xs[index] ?? 0) + pad.x;
    const width = (widths[index] ?? 0) - 2 * pad.x;

    useFont(ctx, font).fontSize(size).fillColor(theme.colors.text);
    lines.forEach((text, lineIndex) => {
      const left = columns[index]?.align === 'right' ? x + width - doc.widthOfString(text) : x;

      doc.text(text, left, top + pad.y + lineIndex * step, { lineBreak: false });
    });
  };

  const header = wrapRow(
    columns.map((column) => column.label ?? ''),
    BOLD,
  );
  const headerHeight = columns.some((column) => column.label) ? rowHeight(header) : 0;
  let cursor = y;

  const drawTableHeader = () => {
    if (headerHeight === 0) {
      return;
    }

    header.forEach((lines, index) => {
      const cell = [xs[index] ?? 0, cursor, widths[index] ?? 0, headerHeight] as const;

      doc.rect(...cell).fill(theme.colors.tableHeader);
      doc
        .lineWidth(theme.lines.border)
        .strokeColor(theme.colors.border)
        .rect(...cell)
        .stroke();
      drawCell(lines, index, cursor, BOLD);
    });
    cursor += headerHeight;
  };
  const nextPage = () => {
    doc.addPage();
    cursor = page.top;
    drawTableHeader();
  };

  if (cursor + headerHeight + step + 2 * pad.y > page.bottom) {
    doc.addPage();
    cursor = page.top;
  }

  drawTableHeader();

  items.forEach((item, itemIndex) => {
    let row = wrapRow(
      columns.map((column) => column.value(item, itemIndex)),
      FONT,
    );

    while (cursor + rowHeight(row) > page.bottom) {
      const fresh = cursor === page.top + headerHeight;
      const tallerThanPage = page.top + headerHeight + rowHeight(row) > page.bottom;
      const fits = Math.floor((page.bottom - cursor - 2 * pad.y) / step);

      if (!fresh && (!tallerThanPage || fits < 1)) {
        nextPage();
        continue;
      }

      // Al menos un renglón por página, para que siempre avance.
      const count = Math.max(1, Math.min(fits, lineCount(row) - 1));

      row.forEach((lines, index) => drawCell(lines.slice(0, count), index, cursor, FONT));
      row = row.map((lines) => lines.slice(count));
      nextPage();
    }

    row.forEach((lines, index) => drawCell(lines, index, cursor, FONT));
    cursor += rowHeight(row);
    line(ctx, page.left, cursor, page.right, cursor, theme.lines.rowDivider, theme.colors.rowDivider);
  });

  return cursor + 4 * PX;
}

/**
 * El recibo no lleva tabla: "Recibí(mos) la suma de PESOS … (importe) en concepto de: …", como los recibos de
 * Comprobantes en línea. El concepto son las descripciones del detalle o, con `conceptoDetallado`, un renglón por ítem
 * con su cantidad, su precio y su total.
 */
export function drawReceipt(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const { receipt } = theme.texts;
  const x = page.left + 8 * PX;
  const width = page.inner - 16 * PX;
  const style = { size: theme.sizes.receiver, width };
  const amount = `${currencyName(data)} ${amountToWords(data.importeTotal)} (${formatMoney(data.importeTotal, data)})`;
  let cursor = y + 4 * PX;

  cursor += writeSegments(
    ctx,
    [
      [FONT, `${receipt.received} `],
      [BOLD, amount],
    ],
    x,
    cursor,
    style,
  );
  cursor += 4 * PX;
  cursor += writeSegments(
    ctx,
    [
      [FONT, `${receipt.concept} `],
      [BOLD, data.conceptoDetallado ? '' : data.items.map((item) => item.descripcion).join('; ')],
    ],
    x,
    cursor,
    style,
  );

  if (data.conceptoDetallado) {
    return drawRows(ctx, data.items, receiptColumns(data), cursor + 4 * PX);
  }

  return cursor + 10 * PX;
}
