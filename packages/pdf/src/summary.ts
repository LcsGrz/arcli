import { ARCA_MARKS } from './arca.js';
import { BOLD, box, type Ctx, FONT, ITALIC, lineHeight, PX, useFont, write, writeSegments } from './context.js';
import { amountToWords, currencyName, formatDate, formatMoney } from './format.js';
import { buildArcaQrUrl, qrMatrix } from './qr.js';
import type { InvoicePdfData } from './types.js';

/** Un renglón de totales: la etiqueta y el importe, alineados a la derecha. */
function totalsRow(ctx: Ctx, label: string, amount: string, x: number, width: number, y: number): number {
  const { totals } = ctx.theme.sizes;
  const labelWidth = width * 0.6;

  write(ctx, label, x, y, { align: 'right', size: totals, width: labelWidth - 8 * PX });
  write(ctx, amount, x + labelWidth, y, { align: 'right', size: totals, width: width * 0.4 });

  return lineHeight(ctx, totals) + PX;
}

/** "Importe Total" en su recuadro y, debajo, el importe en letras. */
function totalBox(ctx: Ctx, data: InvoicePdfData, x: number, width: number, y: number, label: string): number {
  const { sizes } = ctx.theme;
  const labelWidth = width * 0.6;
  const height = lineHeight(ctx, sizes.total) + 8 * PX;
  let cursor = y + 4 * PX;

  box(ctx, x, cursor, width, height);
  write(ctx, label, x + 6 * PX, cursor + 4 * PX, {
    align: 'right',
    font: BOLD,
    size: sizes.total,
    width: labelWidth - 14 * PX,
  });
  write(ctx, formatMoney(data.importeTotal, data.moneda), x + labelWidth, cursor + 4 * PX, {
    align: 'right',
    font: BOLD,
    size: sizes.total,
    width: width * 0.4 - 6 * PX,
  });
  cursor += height + 4 * PX;

  return cursor - y;
}

function amountInWords(ctx: Ctx, data: InvoicePdfData): string {
  return `${ctx.theme.texts.amountInWords} ${currencyName(data.moneda)} ${amountToWords(data.importeTotal)}`;
}

function wordsRow(ctx: Ctx, data: InvoicePdfData, x: number, width: number, y: number): number {
  return (
    2 * PX + write(ctx, amountInWords(ctx, data), x, y + 2 * PX, { align: 'right', size: ctx.theme.sizes.words, width })
  );
}

/** Los totales de la C (y de las letras sin un bloque propio). */
function drawPlainTotals(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const width = page.inner * 0.52;
  const x = page.right - width;
  let cursor = y;

  cursor += totalsRow(
    ctx,
    theme.texts.totals.netTaxed,
    formatMoney(data.importeNetoGravado, data.moneda),
    x,
    width,
    cursor,
  );
  cursor += totalBox(ctx, data, x, width, cursor, theme.texts.totals.total);
  cursor += wordsRow(ctx, data, x, width, cursor);

  return cursor;
}

function drawQr(ctx: Ctx, data: InvoicePdfData, x: number, y: number): void {
  if (ctx.dry) {
    return;
  }

  const matrix = qrMatrix(buildArcaQrUrl(data));
  const module = ARCA_MARKS.qr / matrix.length;
  const { doc } = ctx;

  matrix.forEach((row, rowIndex) =>
    row.forEach((dark, colIndex) => {
      if (dark) {
        doc.rect(x + colIndex * module, y + rowIndex * module, module, module);
      }
    }),
  );
  doc.fill(ARCA_MARKS.color);
}

/** El logo de ARCA de la plantilla (era un SVG con texto): "ARCA" y el nombre del organismo, centrados. */
function drawArcaLogo(ctx: Ctx, x: number, y: number): void {
  if (ctx.dry) {
    return;
  }

  const { doc, theme } = ctx;
  const scale = (120 / 220) * PX;
  const center = x + 110 * scale;
  const lines = [
    { baseline: 48, font: BOLD, size: 52, spacing: 2, text: 'ARCA' },
    { baseline: 64, font: FONT, size: 9.5, spacing: 0.8, text: 'AGENCIA DE RECAUDACIÓN' },
    { baseline: 76, font: FONT, size: 9.5, spacing: 0.8, text: 'Y CONTROL ADUANERO' },
  ];

  doc.fillColor(theme.colors.secondary);

  for (const entry of lines) {
    const size = entry.size * scale;
    const spacing = entry.spacing * scale;

    useFont(ctx, entry.font).fontSize(size);

    const width = doc.widthOfString(entry.text, { characterSpacing: spacing });
    const ascender = (doc as unknown as { readonly _font: { readonly ascender: number } })._font.ascender;

    doc.text(entry.text, center - width / 2, y + entry.baseline * scale - (ascender / 1000) * size, {
      characterSpacing: spacing,
      lineBreak: false,
    });
  }
}

/** QR, logo de ARCA, CAE con su vencimiento y las leyendas: lo obligatorio, con medidas fijas. */
function drawAuthorization(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const blockX = page.left + ARCA_MARKS.qr + 12 * PX;
  const blockWidth = page.right - blockX;
  let cursor = y + 8 * PX;

  drawQr(ctx, data, page.left, cursor);
  drawArcaLogo(ctx, blockX, cursor);

  let blockY = cursor + 44 * PX + 2 * PX;

  blockY += write(ctx, theme.texts.authorized, blockX, blockY, { font: ITALIC, size: 8, width: blockWidth });
  blockY += 3 * PX;
  blockY += write(ctx, theme.texts.disclaimer, blockX, blockY, { font: ITALIC, size: 6.5, width: blockWidth });
  cursor = Math.max(cursor + ARCA_MARKS.qr, blockY) + 6 * PX;
  cursor += writeSegments(
    ctx,
    [[BOLD, `CAE N°: ${data.cae}    Fecha de Vto. de CAE: ${formatDate(data.caeFechaVencimiento)}`]],
    page.left,
    cursor,
    { color: ARCA_MARKS.color, size: ARCA_MARKS.cae.size, width: page.inner },
  );

  if (data.observaciones) {
    cursor += 3 * PX;
    cursor += write(ctx, `${theme.texts.observations} ${data.observaciones}`, page.left, cursor, {
      color: ARCA_MARKS.legends.color,
      font: ITALIC,
      size: ARCA_MARKS.legends.size,
      width: page.inner,
    });
  }

  return cursor;
}

/** Totales, QR, CAE y leyendas, desde `y`. Devuelve dónde termina; con `ctx.dry`, solo mide. */
export function drawSummary(ctx: Ctx, data: InvoicePdfData, y: number): number {
  return drawAuthorization(ctx, data, drawPlainTotals(ctx, data, y));
}
