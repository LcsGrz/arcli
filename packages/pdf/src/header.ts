import { ARCA_MARKS } from './arca.js';
import {
  BOLD,
  box,
  type Ctx,
  FONT,
  line,
  lineHeight,
  measure,
  measureSegments,
  PX,
  type Segment,
  type TextStyle,
  write,
  writeSegments,
} from './context.js';
import { formatCuit, formatDate, formatVoucherNumber, voucherHeading } from './format.js';
import type { InvoicePdfData } from './types.js';

/** El recuadro de arriba con la copia ("ORIGINAL", "DUPLICADO"). */
export function drawBanner(ctx: Ctx, copy: string, y: number): number {
  const { page, theme } = ctx;
  const height = lineHeight(ctx, theme.sizes.banner) + 10 * PX;

  box(ctx, page.left, y, page.inner, height);
  write(ctx, copy, page.left, y + 5 * PX, { align: 'center', font: BOLD, size: theme.sizes.banner, width: page.inner });

  return y + height + 6 * PX;
}

interface StackEntry {
  readonly gap: number;
  readonly style: TextStyle;
  readonly text: string;
}

function stackHeight(ctx: Ctx, stack: readonly StackEntry[]): number {
  return stack.reduce((sum, entry) => sum + entry.gap + measure(ctx, entry.text, entry.style), 0);
}

function drawStack(ctx: Ctx, stack: readonly StackEntry[], x: number, top: number): void {
  let cursor = top;

  for (const entry of stack) {
    cursor += entry.gap;
    cursor += write(ctx, entry.text, x, cursor, entry.style);
  }
}

/** Logo del emisor, opcional: arriba de sus datos, alineado según el tema. */
function logoBox(ctx: Ctx, logo: string | undefined, column: number) {
  if (!logo) {
    return undefined;
  }

  const { align } = ctx.theme.logo;
  // Nunca más ancho que su columna: taparía la letra del comprobante.
  const width = Math.min(ctx.theme.logo.width, column);
  const image = ctx.doc.openImage(logo);
  const offset = align === 'left' ? 0 : align === 'center' ? (column - width) / 2 : column - width;

  return { height: (width * image.height) / image.width + 4 * PX, offset, width };
}

/**
 * Emisor a la izquierda, letra y código en el medio y tipo, número y fecha a la derecha; abajo, la condición frente al
 * IVA y los datos fiscales del emisor.
 */
export function drawHeader(ctx: Ctx, data: InvoicePdfData, logo: string | undefined, y: number): number {
  const { page, theme } = ctx;
  const { sizes, texts } = theme;
  const center = data.leyendaLetra ? ARCA_MARKS.letterLegend.column : 54 * PX;
  const column = (page.inner - center) / 2;
  const pad = 8 * PX;
  const inner = column - 2 * pad;
  const right = { align: 'right' as const, font: BOLD, width: inner };

  const issuer: StackEntry[] = [
    { gap: 0, style: { size: sizes.small, width: inner }, text: texts.issuerName },
    { gap: 2 * PX, style: { font: BOLD, size: sizes.issuerName, width: inner }, text: data.emisor.razonSocial },
    { gap: 2 * PX, style: { size: sizes.small, width: inner }, text: texts.address },
    { gap: PX, style: { size: sizes.small, width: inner }, text: data.emisor.domicilioComercial },
  ];
  const voucher: StackEntry[] = [
    { gap: 0, style: { ...right, size: sizes.voucherTitle }, text: voucherHeading(data) },
    {
      gap: 3 * PX,
      style: { ...right, size: sizes.voucherNumber },
      text: `Nro.:${formatVoucherNumber(data.puntoVenta, data.cbteDesde)}`,
    },
    { gap: 6 * PX, style: { ...right, size: sizes.voucherDate }, text: `Fecha: ${formatDate(data.cbteFecha)}` },
  ];
  const image = logoBox(ctx, logo, inner);
  const issuerHeight = (image?.height ?? 0) + stackHeight(ctx, issuer);
  const voucherHeight = stackHeight(ctx, voucher);
  const letterHeight = drawLetter({ ...ctx, dry: true }, data, 0, center, 0);
  const topHeight = Math.max(75 * PX, issuerHeight + 2 * pad, voucherHeight + 2 * pad, letterHeight);
  let issuerTop = y + (topHeight - issuerHeight) / 2;

  if (image && logo && !ctx.dry) {
    // PDFKit guarda la imagen abierta por su origen: no se decodifica dos veces.
    ctx.doc.image(logo, page.left + pad + image.offset, issuerTop, { width: image.width });
  }

  issuerTop += image?.height ?? 0;
  drawStack(ctx, issuer, page.left + pad, issuerTop);
  drawStack(ctx, voucher, page.left + column + center + pad, y + (topHeight - voucherHeight) / 2);
  drawLetter(ctx, data, page.left + column, center, y);
  line(ctx, page.left + column, y, page.left + column, y + topHeight);
  line(ctx, page.left + column + center, y, page.left + column + center, y + topHeight);
  line(ctx, page.left + column, y + topHeight, page.left + column + center, y + topHeight);

  const bottomHeight = drawFiscalRow(ctx, data, y + topHeight);

  box(ctx, page.left, y, page.inner, topHeight + bottomHeight);

  return y + topHeight + bottomHeight + 6 * PX;
}

/**
 * La letra en su recuadro, el código del comprobante y, si la lleva, la leyenda: obligatorios, con medidas fijas y en su
 * propia columna, donde no llegan el logo ni la razón social. Devuelve el alto que ocupan.
 */
function drawLetter(ctx: Ctx, data: InvoicePdfData, x: number, width: number, y: number): number {
  const { box: size, codeSize, size: letterSize } = ARCA_MARKS.letter;
  const letterX = x + (width - size) / 2;
  const top = y + 6 * PX;

  if (!ctx.dry) {
    ctx.doc.lineWidth(1).strokeColor(ARCA_MARKS.color).rect(letterX, top, size, size).stroke();
  }

  write(ctx, data.cbteLetra, letterX, top + (size - lineHeight(ctx, letterSize)) / 2, {
    align: 'center',
    color: ARCA_MARKS.color,
    font: BOLD,
    size: letterSize,
    width: size,
  });
  let bottom = top + size + 2 * PX;

  bottom += write(ctx, `COD.${data.cbteTipo}`, x, bottom, {
    align: 'center',
    color: ARCA_MARKS.color,
    size: codeSize,
    width,
  });

  if (data.leyendaLetra) {
    bottom += write(ctx, data.leyendaLetra, x, bottom, {
      align: 'center',
      color: ARCA_MARKS.color,
      font: BOLD,
      size: ARCA_MARKS.letterLegend.size,
      width,
    });
  }

  return bottom + 2 * PX - y;
}

function drawFiscalRow(ctx: Ctx, data: InvoicePdfData, y: number): number {
  const { page, theme } = ctx;
  const size = theme.sizes.small;
  const half = page.inner / 2;
  const ivaWidth = half - 16 * PX;
  const ivaSegments: Segment[] = [
    [BOLD, `${theme.texts.ivaCondition} `],
    [FONT, data.emisor.condicionIva],
  ];
  const exportLegend = data.condicionIvaExportacion;
  const ivaHeight =
    measureSegments(ctx, ivaSegments, size, ivaWidth) +
    (exportLegend ? measure(ctx, exportLegend, { font: BOLD, size, width: ivaWidth }) : 0);
  const facts: Segment[][] = [
    [
      [BOLD, 'CUIT:  '],
      [FONT, formatCuit(data.emisor.cuit)],
    ],
    [
      [BOLD, `${theme.texts.grossIncome}  `],
      [FONT, data.emisor.iibb],
    ],
    [
      [BOLD, `${theme.texts.activityStart}  `],
      [FONT, formatDate(data.emisor.fechaInicioActividades)],
    ],
  ];
  const factsWidth = half - 20 * PX;
  // Un dato largo (los Ingresos Brutos de un convenio multilateral) ocupa los renglones que necesite.
  const factStyle = { align: 'right', size, width: factsWidth } as const;
  const factHeights = facts.map((segments) => writeSegments({ ...ctx, dry: true }, segments, 0, 0, factStyle) + PX);
  const factsHeight = factHeights.reduce((sum, factHeight) => sum + factHeight, 0);
  const height = Math.max(36 * PX, ivaHeight + 10 * PX, factsHeight + 8 * PX);
  let ivaY = y + (height - ivaHeight) / 2;

  ivaY += writeSegments(ctx, ivaSegments, page.left + 8 * PX, ivaY, { size, width: ivaWidth });

  if (exportLegend) {
    // La leyenda de IVA de la E es obligatoria: va con el color fijo.
    write(ctx, exportLegend, page.left + 8 * PX, ivaY, { color: ARCA_MARKS.color, font: BOLD, size, width: ivaWidth });
  }

  let factY = y + (height - factsHeight) / 2;

  facts.forEach((segments, index) => {
    writeSegments(ctx, segments, page.left + half + 10 * PX, factY, factStyle);
    factY += factHeights[index] ?? 0;
  });
  line(ctx, page.left + half, y, page.left + half, y + height);

  return height;
}
