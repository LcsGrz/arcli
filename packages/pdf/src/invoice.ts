import PDFDocument from 'pdfkit';

import { type Ctx, FONT, line, MM, pageBox, PX, useFont } from './context.js';
import { drawItems, drawReceipt } from './detail.js';
import { formatVoucherNumber, isReceipt, voucherHeading } from './format.js';
import { drawBanner, drawHeader } from './header.js';
import { drawAssociated, drawExportReceiver, drawFce, drawPaymentAccount, drawReceiver } from './receiver.js';
import { drawSummary } from './summary.js';
import { resolveTheme } from './theme.js';
import type { InvoicePdfData, InvoicePdfOptions } from './types.js';

/** Aire entre el resumen y el pie, como el ajuste de la plantilla original. */
const SUMMARY_SLACK = 5 * PX;

/**
 * El resumen (totales, QR y CAE) va entero y pegado al pie de la última página. Si no entra debajo del detalle, pasa
 * a una página nueva: no se corta entre dos.
 */
function placeSummary(ctx: Ctx, data: InvoicePdfData, y: number): void {
  const { page } = ctx;
  const height = drawSummary({ ...ctx, dry: true }, data, 0);

  if (y + height + SUMMARY_SLACK > page.bottom) {
    ctx.doc.addPage();
  }

  drawSummary(ctx, data, Math.max(page.bottom - height - SUMMARY_SLACK, page.top));
}

/** "Pág. n/N" (y el texto del pie, si hay) en cada página de una copia. */
function drawFooters(ctx: Ctx, firstPage: number, footerText: string | undefined): void {
  const { doc, page, theme } = ctx;
  const range = doc.bufferedPageRange();
  const total = range.start + range.count - firstPage;
  const y = page.height - 25;
  const textY = y + 3 * PX + 1;

  for (let index = firstPage; index < range.start + range.count; index++) {
    doc.switchToPage(index);

    // Escribir en el margen de abajo sin que PDFKit agregue una página.
    const { bottom } = doc.page.margins;

    doc.page.margins.bottom = 0;
    line(ctx, 0, y, page.width, y, theme.lines.footer);
    useFont(ctx, FONT).fontSize(theme.sizes.footer).fillColor(theme.colors.text);

    if (footerText) {
      doc.text(footerText, 20 * MM, textY, { lineBreak: false });
    }

    doc.text(`${theme.texts.page} ${index - firstPage + 1}/${total}`, 20 * MM, textY, {
      align: 'right',
      lineBreak: false,
      width: page.width - 40 * MM,
    });
    doc.page.margins.bottom = bottom;
  }
}

function drawCopy(ctx: Ctx, data: InvoicePdfData, options: InvoicePdfOptions, copy: string): void {
  let y = drawBanner(ctx, copy, ctx.page.top);

  y = drawHeader(ctx, data, options.logo, y);
  y = data.cbteLetra === 'E' ? drawExportReceiver(ctx, data, y) : drawReceiver(ctx, data, y);
  y = drawFce(ctx, data, y);
  y = drawPaymentAccount(ctx, data, y);
  y = drawAssociated(ctx, data, y);
  y = isReceipt(data.cbteTipo) ? drawReceipt(ctx, data, y) : drawItems(ctx, data, y);
  placeSummary(ctx, data, y);
}

/** Letras que sabe dibujar: las de WSFEv1 (A, B y C, con sus notas, recibos y FCE) y la E de WSFEX. */
const SUPPORTED_LETTERS: ReadonlySet<string> = new Set(['A', 'B', 'C', 'E']);

/**
 * Dibuja el PDF de un comprobante y devuelve sus bytes. No usa navegador ni red: el QR se arma con los datos del
 * comprobante. Con `options.copies`, una tanda de páginas por copia, cada una con su numeración; con `options.theme`,
 * otro aspecto (lo obligatorio de ARCA no cambia).
 */
export async function generateInvoicePdf(data: InvoicePdfData, options: InvoicePdfOptions = {}): Promise<Buffer> {
  if (!SUPPORTED_LETTERS.has(data.cbteLetra)) {
    throw new Error(`@arcli/pdf dibuja comprobantes A, B, C y E: no conoce la letra ${data.cbteLetra}.`);
  }

  const theme = resolveTheme(options.theme);
  const page = pageBox(theme);
  // Tamaño y márgenes van en el documento: las páginas que agrega la tabla al cortar el detalle salen de acá.
  const doc = new PDFDocument({
    autoFirstPage: false,
    bufferPages: true,
    info: {
      Author: data.emisor.razonSocial,
      Creator: 'arcli',
      Title: `${voucherHeading(data)} ${formatVoucherNumber(data.puntoVenta, data.cbteDesde)}`,
    },
    margins: { bottom: theme.page.bottomMargin * MM, left: page.left, right: page.width - page.right, top: page.top },
    size: [page.width, page.height],
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const ctx: Ctx = { doc, dry: false, page, theme };

  for (const copy of options.copies?.length ? options.copies : [theme.texts.copy]) {
    const firstPage = doc.bufferedPageRange().count;

    doc.addPage();
    drawCopy(ctx, data, options, copy);
    drawFooters(ctx, firstPage, options.footerText);
  }

  doc.end();

  return done;
}
