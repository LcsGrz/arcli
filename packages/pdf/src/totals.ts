import {
  BOLD,
  box,
  type Ctx,
  FONT,
  type FontRole,
  ITALIC,
  line,
  lineHeight,
  measure,
  PX,
  useFont,
  write,
  writeSegments,
} from './context.js';
import {
  amountToWords,
  currencyIso,
  currencyName,
  currencyShortName,
  formatDecimal,
  formatMoney,
  isForeignCurrency,
} from './format.js';
import type { InvoicePdfData, InvoicePdfIva, InvoicePdfTax } from './types.js';

/** Las alícuotas de IVA de la A por su código de ARCA (`FEParamGetTiposIva` de WSFEv1), en el orden de la plantilla. */
const IVA_RATES: ReadonlyMap<number, string> = new Map([
  [6, '27%'],
  [5, '21%'],
  [4, '10.5%'],
  [8, '5%'],
  [9, '2.5%'],
  [3, '0%'],
]);

interface Column {
  readonly width: number;
  readonly x: number;
}

interface RowStyle {
  readonly font: FontRole;
  /** Aire a los costados, para lo que va en un recuadro. */
  readonly inset: number;
  readonly size: number;
}

/**
 * Una etiqueta y su importe, alineados a la derecha. El importe tiene el 40 % de la columna, o lo que necesite para no
 * partirse; la etiqueta ocupa el resto y, si no entra, sigue abajo. Devuelve su alto.
 */
function amountRow(ctx: Ctx, label: string, amount: string, column: Column, y: number, style: RowStyle): number {
  const { font, inset, size } = style;
  const amountWidth = Math.max(
    column.width * 0.4 - inset,
    // Un poco más que el texto: con el ancho justo, el redondeo puede partirlo.
    useFont(ctx, font).fontSize(size).widthOfString(amount) + 0.5,
  );
  const labelWidth = column.width - amountWidth - 2 * inset - 8 * PX;
  const right = { align: 'right', font, size } as const;

  return Math.max(
    write(ctx, label, column.x + inset, y, { ...right, width: labelWidth }),
    write(ctx, amount, column.x + column.width - inset - amountWidth, y, { ...right, width: amountWidth }),
  );
}

/** Un renglón de totales. */
function totalsRow(ctx: Ctx, label: string, amount: string, column: Column, y: number): number {
  return amountRow(ctx, label, amount, column, y, { font: FONT, inset: 0, size: ctx.theme.sizes.totals }) + PX;
}

/** "Importe Total" en su recuadro. */
function totalBox(ctx: Ctx, data: InvoicePdfData, label: string, column: Column, y: number): number {
  const top = y + 4 * PX;
  const style: RowStyle = { font: BOLD, inset: 6 * PX, size: ctx.theme.sizes.total };
  const height = amountRow(ctx, label, formatMoney(data.importeTotal, data), column, top + 4 * PX, style) + 8 * PX;

  box(ctx, column.x, top, column.width, height);

  return height + 8 * PX;
}

/** "Moneda: EUROS", arriba de los importes de A, B y C que no están en pesos. */
function currencyRow(ctx: Ctx, data: InvoicePdfData, column: Column, y: number): number {
  if (!isForeignCurrency(data)) {
    return 0;
  }

  const style = { align: 'right', font: BOLD, size: ctx.theme.sizes.totals, width: column.width } as const;
  const text = `${ctx.theme.texts.totals.currency} ${currencyShortName(data)}`;

  return 4 * PX + write(ctx, text, column.x, y + 4 * PX, style);
}

/** "Son PESOS ARGENTINOS (ARS) QUINCE MIL CON 00/100". */
function amountInWords(ctx: Ctx, data: InvoicePdfData): string {
  return `${ctx.theme.texts.amountInWords} ${currencyName(data)} ${amountToWords(data.importeTotal)}`;
}

function wordsRow(ctx: Ctx, data: InvoicePdfData, column: Column, y: number): number {
  const style = { align: 'right' as const, size: ctx.theme.sizes.words, width: column.width };

  return 2 * PX + write(ctx, amountInWords(ctx, data), column.x, y + 2 * PX, style);
}

/**
 * Los renglones que salen siempre (`fixed`, en cero si no vinieron) y después los que vinieron y no están entre esos.
 * Un importe informado nunca queda afuera, aunque se repita. `key` dice cuáles son el mismo renglón.
 */
function fixedRows<T>(fixed: readonly T[], entries: readonly T[], key: (entry: T) => number | string): readonly T[] {
  const keys = new Set(fixed.map(key));

  return [
    ...fixed.flatMap((row) => {
      const matches = entries.filter((entry) => key(entry) === key(row));

      return matches.length > 0 ? matches : [row];
    }),
    ...entries.filter((entry) => !keys.has(key(entry))),
  ];
}

/** El total de "Otros Tributos": el informado o, si no vino, la suma de los tributos. */
function taxesAmount({ importeTributos, tributos = [] }: InvoicePdfData): number {
  return importeTributos ?? tributos.reduce((sum, tax) => sum + tax.importe, 0);
}

/** El cuadro "Otros Tributos" de la A y la B, y de la C que los lleva. */
function drawTaxesTable(ctx: Ctx, data: InvoicePdfData, column: Column, y: number): number {
  const { colors, sizes, texts } = ctx.theme;
  const size = sizes.small;
  const pad = { x: 5 * PX, y: 3 * PX };
  const widths = [0.38, 0.19, 0.17, 0.26].map((fraction) => fraction * column.width);
  const xs = widths.map((_, index) => column.x + widths.slice(0, index).reduce((sum, width) => sum + width, 0));
  const money = (value: number) => formatMoney(value, data);
  const rows: { readonly bold?: boolean; readonly cells: readonly string[] }[] = [
    { bold: true, cells: [texts.taxes.description, texts.taxes.detail, texts.taxes.rate, texts.taxes.amount] },
    ...fixedRows<InvoicePdfTax>(
      texts.taxes.rows.map((descripcion) => ({ descripcion, importe: 0 })),
      data.tributos ?? [],
      (tax) => tax.descripcion,
    ).map((tax) => ({
      cells: [
        tax.descripcion,
        tax.detalle ?? '',
        tax.alicuota === undefined ? '' : formatDecimal(tax.alicuota, 2),
        money(tax.importe),
      ],
    })),
  ];
  let cursor = y;
  const titleHeight = lineHeight(ctx, size) + 2 * pad.y;

  box(ctx, column.x, cursor, column.width, titleHeight, colors.tableHeader);
  write(ctx, texts.taxes.title, column.x + pad.x, cursor + pad.y, { font: BOLD, size, width: column.width });
  cursor += titleHeight;

  for (const row of rows) {
    const font = row.bold ? BOLD : FONT;
    const height =
      Math.max(
        ...row.cells.map((cell, index) => measure(ctx, cell, { font, size, width: (widths[index] ?? 0) - 2 * pad.x })),
      ) +
      2 * pad.y;

    row.cells.forEach((cell, index) => {
      write(ctx, cell, (xs[index] ?? 0) + pad.x, cursor + pad.y, {
        align: index >= 2 ? 'right' : 'left',
        font,
        size,
        width: (widths[index] ?? 0) - 2 * pad.x,
      });
    });

    if (row.bold) {
      line(ctx, column.x, cursor + height, column.x + column.width, cursor + height, ctx.theme.lines.rowDivider);
    }

    cursor += height;
  }

  const totalHeight = lineHeight(ctx, size) + 2 * pad.y;
  const otherTaxes = `${texts.totals.otherTaxes}${isForeignCurrency(data) ? ` ${currencyIso(data)}` : ''}`;

  line(ctx, column.x, cursor, column.x + column.width, cursor);
  write(ctx, otherTaxes, column.x + pad.x, cursor + pad.y, {
    align: 'right',
    font: BOLD,
    size,
    width: (xs[3] ?? 0) - column.x - 2 * pad.x,
  });
  write(ctx, money(taxesAmount(data)), (xs[3] ?? 0) + pad.x, cursor + pad.y, {
    align: 'right',
    font: BOLD,
    size,
    width: (widths[3] ?? 0) - 2 * pad.x,
  });
  cursor += totalHeight;
  box(ctx, column.x, y, column.width, cursor - y);

  return cursor - y;
}

/** Los importes de la derecha de la A: neto, IVA por alícuota, no gravado, exento y tributos. */
function letterATotals(ctx: Ctx, data: InvoicePdfData, column: Column, y: number): number {
  const { totals } = ctx.theme.texts;
  const money = (value: number) => formatMoney(value, data);
  let cursor = y;

  cursor += totalsRow(ctx, totals.netTaxed, money(data.importeNetoGravado), column, cursor);

  const ivaRows = fixedRows<InvoicePdfIva>(
    [...IVA_RATES].map(([id, descripcion]) => ({ descripcion, id, importe: 0 })),
    data.iva ?? [],
    (entry) => entry.id,
  );

  for (const { descripcion, id, importe } of ivaRows) {
    const label = `${totals.iva} ${IVA_RATES.get(id) ?? descripcion}:`;

    cursor += totalsRow(ctx, label, money(importe), column, cursor);
  }

  // La plantilla original no los mostraba; los comprobantes de ARCA sí, cuando hay.
  if (data.importeNetoNoGravado) {
    cursor += totalsRow(ctx, totals.notTaxed, money(data.importeNetoNoGravado), column, cursor);
  }

  if (data.importeExento) {
    cursor += totalsRow(ctx, totals.exempt, money(data.importeExento), column, cursor);
  }

  return cursor - y + totalsRow(ctx, totals.otherTaxes, money(taxesAmount(data)), column, cursor);
}

/** La columna de la izquierda de los totales: "Otros Tributos" y, debajo, la transparencia fiscal. */
export function leftColumn({ page }: Ctx): Column {
  return { width: page.inner * 0.42, x: page.left };
}

/** A, B y la C con tributos: "Otros Tributos" a la izquierda y los importes a la derecha. */
function drawTaxedTotals(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const right = { width: page.inner * 0.52, x: page.right - page.inner * 0.52 };
  const money = (value: number) => formatMoney(value, data);
  const taxesHeight = drawTaxesTable(ctx, data, leftColumn(ctx), y);
  let cursor = y + currencyRow(ctx, data, right, y);

  if (data.cbteLetra === 'A') {
    cursor += letterATotals(ctx, data, right, cursor);
  } else {
    cursor += totalsRow(ctx, theme.texts.totals.subtotal, money(data.importeNetoGravado), right, cursor);
    cursor += totalsRow(ctx, theme.texts.totals.otherTaxes, money(taxesAmount(data)), right, cursor);
  }

  cursor += totalBox(ctx, data, theme.texts.totals.total, right, cursor);
  cursor += wordsRow(ctx, data, right, cursor);

  return Math.max(cursor, y + taxesHeight) + 6 * PX;
}

/** La C sin tributos: el subtotal (como el PDF del portal de ARCA), el total y el importe en letras. */
function drawPlainTotals(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const column = { width: page.inner * 0.52, x: page.right - page.inner * 0.52 };
  let cursor = y + currencyRow(ctx, data, column, y);

  cursor += totalsRow(ctx, theme.texts.totals.subtotal, formatMoney(data.importeNetoGravado, data), column, cursor);
  cursor += totalBox(ctx, data, theme.texts.totals.total, column, cursor);

  return cursor + wordsRow(ctx, data, column, cursor);
}

/** La E: tipo de cambio y divisa en un renglón, y el total en la moneda del comprobante. */
function drawExportTotals(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const size = theme.sizes.small;
  let cursor = y;

  if (data.cotizacion) {
    const height = lineHeight(ctx, size) + 8 * PX;
    const half = page.inner / 2 - 8 * PX;

    box(ctx, page.left, cursor, page.inner, height);
    writeSegments(
      ctx,
      [
        [BOLD, `${theme.texts.export.exchangeRate} `],
        [FONT, formatDecimal(data.cotizacion, 6)],
      ],
      page.left + 8 * PX,
      cursor + 4 * PX,
      { size, width: half },
    );

    if (data.divisa) {
      writeSegments(
        ctx,
        [
          [BOLD, `${theme.texts.export.currency} `],
          [ITALIC, data.divisa],
        ],
        page.left + page.inner / 2,
        cursor + 4 * PX,
        { align: 'right', size, width: half },
      );
    }

    cursor += height + 4 * PX;
  }

  const column = { width: page.inner * 0.52, x: page.right - page.inner * 0.52 };

  return cursor + totalBox(ctx, data, `${theme.texts.totals.total} ${currencyIso(data)}`, column, cursor);
}

/**
 * En moneda extranjera (A, B y C), el total convertido a pesos con la cotización informada, como en los comprobantes
 * de ARCA.
 */
function drawConversion(ctx: Ctx, data: InvoicePdfData, y: number): number {
  if (data.cbteLetra === 'E' || !isForeignCurrency(data) || !data.cotizacion) {
    return y;
  }

  const { page, theme } = ctx;
  const size = theme.sizes.small;
  const text = theme.texts.conversion.replace('{cotizacion}', formatDecimal(data.cotizacion, 3));
  const segments = [
    [FONT, `${text} `],
    [BOLD, formatMoney(Math.round(data.importeTotal * data.cotizacion * 100) / 100)],
  ] as const;
  const width = page.inner - 16 * PX;
  const height = measure(ctx, `${text} ${formatMoney(data.importeTotal * data.cotizacion)}`, {
    font: BOLD,
    size,
    width,
  });
  const top = y + 6 * PX;

  box(ctx, page.left, top, page.inner, height + 10 * PX);
  writeSegments(ctx, segments, page.left + 8 * PX, top + 5 * PX, { align: 'center', size, width });

  return top + height + 10 * PX;
}

/** Los totales de cada letra (y la conversión a pesos, si va), desde `y`. Devuelve dónde terminan. */
export function drawTotals(ctx: Ctx, data: InvoicePdfData, y: number): number {
  switch (data.cbteLetra) {
    case 'A':
    case 'B':
      return drawConversion(ctx, data, drawTaxedTotals(ctx, data, y));
    case 'E':
      return drawExportTotals(ctx, data, y);
    default: {
      // La C puede llevar tributos. Sin ellos, el cuadro no sale en cero: queda como el PDF del portal de ARCA.
      const draw = data.tributos?.length || data.importeTributos ? drawTaxedTotals : drawPlainTotals;

      return drawConversion(ctx, data, draw(ctx, data, y));
    }
  }
}
