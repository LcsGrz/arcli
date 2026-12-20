import { type Align, BOLD, type Ctx, FONT, PX, useFont, writeSegments } from './context.js';
import { amountToWords, currencyIso, currencyName, formatDecimal, formatMoney } from './format.js';
import type { PdfThemeTexts } from './theme.js';
import type { InvoicePdfData, InvoicePdfItem } from './types.js';

interface Column {
  readonly align: Align;
  readonly label: string;
  readonly value: (item: InvoicePdfItem, index: number) => string;
  /** Fracción del ancho útil. */
  readonly width: number;
}

function bonusAmount(item: InvoicePdfItem): number {
  return item.importeBonificacion ?? item.precioUnitario * item.cantidad * ((item.bonificacion ?? 0) / 100);
}

/** Las columnas del detalle de cada letra, como en la plantilla de `@arcasdk/pdf` 0.2.x. */
function columnsFor(data: InvoicePdfData, texts: PdfThemeTexts['columns']): readonly Column[] {
  const money = (value: number) => formatMoney(value, data.moneda);
  const quantity: Column = {
    align: 'left',
    label: texts.quantity,
    value: (item) => `${item.cantidad} ${item.unidadMedida}`,
    width: 0.1,
  };
  const bonus = (percent: number, amount: number): Column[] => [
    { align: 'right', label: texts.bonusPercent, value: (item) => `${item.bonificacion ?? 0}%`, width: percent },
    { align: 'right', label: texts.bonusAmount, value: (item) => money(bonusAmount(item)), width: amount },
  ];

  switch (data.cbteLetra) {
    case 'A':
      return [
        quantity,
        { align: 'left', label: texts.product, value: (item) => item.descripcion, width: 0.25 },
        { align: 'right', label: texts.unitPrice, value: (item) => money(item.precioUnitario), width: 0.13 },
        ...bonus(0.08, 0.1),
        {
          align: 'right',
          label: texts.ivaPercent,
          value: (item) => (item.alicuotaIva === undefined ? '-' : `${item.alicuotaIva}%`),
          width: 0.08,
        },
        { align: 'right', label: texts.subtotalWithoutIva, value: (item) => money(item.subtotal), width: 0.26 },
      ];
    case 'E': {
      // Como la E de ARCA: cantidad y precio sin símbolo y con 6 decimales; el total del ítem, en la moneda.
      const iso = currencyIso(data.moneda);

      return [
        {
          align: 'left',
          label: texts.item,
          value: (item, index) => (item.codigo ?? String(index + 1)).padStart(4, '0'),
          width: 0.07,
        },
        // La unidad va en su columna: PDFKit 0.21 mide mal una celda con saltos de línea y la corta.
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

/**
 * La tabla del detalle. PDFKit la corta entre renglones cuando no entra y repite el encabezado arriba de la página
 * nueva. No se puede medir sin dibujar: va en el flujo, nunca en modo `dry`.
 */
export function drawItems(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { doc, page, theme } = ctx;
  const size = theme.sizes.table;
  const columns = columnsFor(data, theme.texts.columns);
  const padding = { bottom: 5 * PX, left: 4 * PX, right: 4 * PX, top: 5 * PX };
  const lineGap = size * theme.lineHeight - useFont(ctx, FONT).fontSize(size).currentLineHeight(true);

  doc.table({
    columnStyles: columns.map((column) => ({ align: { x: column.align, y: 'top' }, width: column.width * page.inner })),
    data: [
      columns.map((column) => column.label),
      ...data.items.map((item, index) => columns.map((column) => column.value(item, index))),
    ],
    defaultStyle: {
      font: { size, src: theme.fonts.regular },
      padding,
      textColor: theme.colors.text,
      textOptions: { lineGap },
    },
    headerRows: 1,
    position: { x: page.left, y },
    rowStyles: (row: number) =>
      row === 0
        ? {
            backgroundColor: theme.colors.tableHeader,
            border: theme.lines.border,
            borderColor: theme.colors.border,
            font: { size, src: theme.fonts.bold },
          }
        : { border: [0, 0, theme.lines.rowDivider, 0], borderColor: theme.colors.rowDivider },
  });

  return doc.y + 4 * PX;
}

/**
 * El recibo no lleva tabla: "Recibí(mos) la suma de PESOS … (importe) en concepto de: …", como los recibos de
 * Comprobantes en línea. El concepto son las descripciones del detalle.
 */
export function drawReceipt(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const { receipt } = theme.texts;
  const x = page.left + 8 * PX;
  const width = page.inner - 16 * PX;
  const style = { size: theme.sizes.receiver, width };
  const amount = `${currencyName(data.moneda)} ${amountToWords(data.importeTotal)} (${formatMoney(data.importeTotal, data.moneda)})`;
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
      [BOLD, data.items.map((item) => item.descripcion).join('; ')],
    ],
    x,
    cursor,
    style,
  );

  return cursor + 10 * PX;
}
