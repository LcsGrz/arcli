import { ARCA_MARKS } from './arca.js';
import { BOLD, box, type Ctx, FONT, ITALIC, PX, useFont, write, writeSegments } from './context.js';
import { formatDate, formatMoney } from './format.js';
import { buildArcaQrUrl, qrMatrix } from './qr.js';
import { drawTotals, leftColumn } from './totals.js';
import type { InvoicePdfData } from './types.js';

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

/** La transparencia fiscal en su recuadro: el título y un renglón por importe. Devuelve dónde termina. */
function drawTransparency(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { transparenciaFiscal: amounts } = data;

  if (!amounts) {
    return y;
  }

  const { iva, otherTaxes, title } = ARCA_MARKS.transparency;
  const { color, size } = ARCA_MARKS.legends;
  const column = leftColumn(ctx);
  const pad = 5 * PX;
  const top = y + 4 * PX;
  const rows = [
    [BOLD, title],
    [FONT, `${iva} ${formatMoney(amounts.ivaContenido, data)}`],
    [FONT, `${otherTaxes} ${formatMoney(amounts.otrosImpuestosNacionalesIndirectos, data)}`],
  ] as const;
  let cursor = top + pad;

  for (const [font, text] of rows) {
    cursor += write(ctx, text, column.x + pad, cursor, { color, font, size, width: column.width - 2 * pad });
  }

  cursor += pad;
  box(ctx, column.x, top, column.width, cursor - top);

  return cursor;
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

  const legends = [
    ...(data.leyendas ?? []),
    ...(data.observaciones ? [`${theme.texts.observations} ${data.observaciones}`] : []),
  ];

  for (const legend of legends) {
    cursor += 3 * PX;
    cursor += write(ctx, legend, page.left, cursor, {
      color: ARCA_MARKS.legends.color,
      font: ITALIC,
      size: ARCA_MARKS.legends.size,
      width: page.inner,
    });
  }

  return cursor;
}

/** Totales, transparencia fiscal, QR, CAE y leyendas, desde `y`. Devuelve dónde termina; con `ctx.dry`, solo mide. */
export function drawSummary(ctx: Ctx, data: InvoicePdfData, y: number): number {
  return drawAuthorization(ctx, data, drawTransparency(ctx, data, drawTotals(ctx, data, y)));
}
