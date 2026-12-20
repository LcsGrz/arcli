import PDFDocument from 'pdfkit';

import {
  amountToWords,
  currencyName,
  formatCuit,
  formatDate,
  formatDocument,
  formatMoney,
  formatVoucherNumber,
  voucherTitle,
} from './format.js';
import { buildArcaQrUrl, qrMatrix } from './qr.js';
import type { InvoicePdfData, InvoicePdfOptions } from './types.js';

/*
 * Medidas copiadas de la plantilla de `@arcasdk/pdf` 0.2.x, que estaban en px de CSS (96 por pulgada) sobre una A4
 * con 10 mm de margen y 18 mm abajo para el pie. Acá todo va en puntos (72 por pulgada).
 */
const PX = 0.75;
const MM = 72 / 25.4;
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 10 * MM;
const BOTTOM_MARGIN = 18 * MM;
const LEFT = MARGIN;
const RIGHT = PAGE_WIDTH - MARGIN;
const WIDTH = RIGHT - LEFT;
const CONTENT_BOTTOM = PAGE_HEIGHT - BOTTOM_MARGIN;

/**
 * Nombres de las fuentes del documento. Se registran al crearlo: las estándar del PDF (Helvetica, sin incrustar) o las
 * que lleguen en `options.fonts`.
 */
const FONT = 'regular';
const BOLD = 'bold';
const ITALIC = 'italic';
const STANDARD_FONTS = { bold: 'Helvetica-Bold', italic: 'Helvetica-Oblique', regular: 'Helvetica' } as const;
/** El `line-height` de la plantilla. */
const LINE_HEIGHT = 1.35;
/**
 * Donde cae la base del primer renglón en el navegador, por punto de cuerpo: medio interlineado más el ascendente de
 * Arial (0,905), con una caja de 1,117.
 */
const CSS_BASELINE = (LINE_HEIGHT - 1.117) / 2 + 0.905;

type Doc = PDFKit.PDFDocument;
type Align = 'center' | 'left' | 'right';

interface TextStyle {
  readonly align?: Align;
  readonly color?: string;
  readonly font?: string;
  readonly size: number;
  readonly width: number;
}

/** La fuente activa de PDFKit: su ascendente (en milésimas del cuerpo) no está en la API pública. */
function currentAscender(doc: Doc): number {
  return (doc as unknown as { readonly _font: { readonly ascender: number } })._font.ascender;
}

/**
 * Lo que hay que agregarle a PDFKit para imitar el renglón de CSS con la fuente y el cuerpo activos: el espacio entre
 * renglones y cuánto bajar el primero.
 */
function lineMetrics(doc: Doc, size: number): { readonly gap: number; readonly offset: number } {
  doc.fontSize(size);

  return {
    gap: size * LINE_HEIGHT - doc.currentLineHeight(true),
    offset: size * CSS_BASELINE - (currentAscender(doc) / 1000) * size,
  };
}

/** Alto del texto, en renglones de CSS. */
function measure(doc: Doc, text: string, style: TextStyle): number {
  doc.font(style.font ?? FONT);

  return doc.heightOfString(text, { lineGap: lineMetrics(doc, style.size).gap, width: style.width });
}

/** Escribe un texto que puede ocupar varios renglones y devuelve su alto. */
function write(doc: Doc, text: string, x: number, y: number, style: TextStyle): number {
  const height = measure(doc, text, style);
  const { gap, offset } = lineMetrics(doc, style.size);

  doc
    .fillColor(style.color ?? 'black')
    .text(text, x, y + offset, { align: style.align ?? 'left', lineGap: gap, width: style.width });

  return height;
}

/** Un renglón con partes en negrita ("Domicilio:" + valor). */
type Segment = readonly [font: string, text: string];

function measureSegments(doc: Doc, segments: readonly Segment[], size: number, width: number): number {
  // Medido todo en negrita: si cambia el corte de renglón, sobra lugar en vez de faltar.
  return measure(doc, segments.map(([, text]) => text).join(''), { font: BOLD, size, width });
}

function writeSegments(
  doc: Doc,
  segments: readonly Segment[],
  x: number,
  y: number,
  style: Omit<TextStyle, 'font'>,
): number {
  doc.fillColor(style.color ?? 'black').font(BOLD);

  const { gap, offset } = lineMetrics(doc, style.size);

  if (style.align === 'right') {
    // PDFKit alinea cada parte por separado: un renglón alineado a la derecha se arma de derecha a izquierda.
    let right = x + style.width;

    for (const [font, text] of [...segments].reverse()) {
      right -= doc.font(font).widthOfString(text);
      doc.text(text, right, y + offset, { lineBreak: false });
    }

    return style.size * LINE_HEIGHT;
  }

  const height = measureSegments(doc, segments, style.size, style.width);

  doc.x = x;
  doc.y = y + offset;
  segments.forEach(([font, text], index) => {
    doc.font(font).text(text, { continued: index < segments.length - 1, lineGap: gap, width: style.width });
  });

  return height;
}

function box(doc: Doc, x: number, y: number, width: number, height: number): void {
  doc.lineWidth(1).strokeColor('black').rect(x, y, width, height).stroke();
}

function line(doc: Doc, x1: number, y1: number, x2: number, y2: number, width = 1, color = 'black'): void {
  doc.lineWidth(width).strokeColor(color).moveTo(x1, y1).lineTo(x2, y2).stroke();
}

function drawBanner(doc: Doc, copy: string, y: number): number {
  const height = 12 * LINE_HEIGHT + 10 * PX;

  box(doc, LEFT, y, WIDTH, height);
  write(doc, copy, LEFT, y + 5 * PX, { align: 'center', font: BOLD, size: 12, width: WIDTH });

  return y + height + 6 * PX;
}

function drawHeader(doc: Doc, data: InvoicePdfData, options: InvoicePdfOptions, y: number): number {
  const center = 54 * PX;
  const column = (WIDTH - center) / 2;
  const pad = 8 * PX;
  const inner = column - 2 * pad;
  const title = `${voucherTitle(data.cbteTipo, data.cbteDescripcion)} ${data.cbteLetra}`;
  const logo = options.logo ? doc.openImage(options.logo) : undefined;
  const logoWidth = 60 * PX;
  const logoHeight = logo ? (logoWidth * logo.height) / logo.width + 4 * PX : 0;

  const issuer = [
    { gap: 0, style: { size: 7.5, width: inner }, text: 'Razón social:' },
    { gap: 2 * PX, style: { font: BOLD, size: 10, width: inner }, text: data.emisor.razonSocial },
    { gap: 2 * PX, style: { size: 7.5, width: inner }, text: 'Domicilio:' },
    { gap: PX, style: { size: 7.5, width: inner }, text: data.emisor.domicilioComercial },
  ];
  const voucher = [
    { gap: 0, style: { align: 'right' as const, font: BOLD, size: 13, width: inner }, text: title },
    {
      gap: 3 * PX,
      style: { align: 'right' as const, font: BOLD, size: 11, width: inner },
      text: `Nro.:${formatVoucherNumber(data.puntoVenta, data.cbteDesde)}`,
    },
    {
      gap: 6 * PX,
      style: { align: 'right' as const, font: BOLD, size: 9, width: inner },
      text: `Fecha: ${formatDate(data.cbteFecha)}`,
    },
  ];
  const stackHeight = (stack: typeof issuer) =>
    stack.reduce((sum, entry) => sum + entry.gap + measure(doc, entry.text, entry.style), 0);
  const issuerHeight = logoHeight + stackHeight(issuer);
  const voucherHeight = stackHeight(voucher);
  const topHeight = Math.max(75 * PX, issuerHeight + 2 * pad, voucherHeight + 2 * pad);

  const drawStack = (stack: typeof issuer, x: number, top: number) => {
    let cursor = top;

    for (const entry of stack) {
      cursor += entry.gap;
      cursor += write(doc, entry.text, x, cursor, entry.style);
    }
  };

  let issuerTop = y + (topHeight - issuerHeight) / 2;

  if (options.logo) {
    // PDFKit guarda la imagen abierta por su origen: no se decodifica dos veces.
    doc.image(options.logo, LEFT + pad, issuerTop, { width: logoWidth });
    issuerTop += logoHeight;
  }

  drawStack(issuer, LEFT + pad, issuerTop);
  drawStack(voucher, LEFT + column + center + pad, y + (topHeight - voucherHeight) / 2);

  // La letra en su recuadro, con el código del comprobante debajo.
  const letterBox = 46 * PX;
  const letterX = LEFT + column + (center - letterBox) / 2;

  doc
    .lineWidth(1)
    .rect(letterX, y + 6 * PX, letterBox, letterBox)
    .stroke();
  write(doc, data.cbteLetra, letterX, y + 6 * PX + (letterBox - 28 * LINE_HEIGHT) / 2, {
    align: 'center',
    font: BOLD,
    size: 28,
    width: letterBox,
  });
  write(doc, `COD.${data.cbteTipo}`, LEFT + column, y + 6 * PX + letterBox + 2 * PX, {
    align: 'center',
    size: 7,
    width: center,
  });
  line(doc, LEFT + column, y, LEFT + column, y + topHeight);
  line(doc, LEFT + column + center, y, LEFT + column + center, y + topHeight);
  line(doc, LEFT + column, y + topHeight, LEFT + column + center, y + topHeight);

  // Abajo: condición frente al IVA a la izquierda; CUIT, IIBB e inicio de actividades a la derecha.
  const half = WIDTH / 2;
  const bottomY = y + topHeight;
  const ivaSegments: Segment[] = [
    [BOLD, 'Condición frente al IVA: '],
    [FONT, data.emisor.condicionIva],
  ];
  const ivaWidth = half - 16 * PX;
  const ivaHeight =
    measureSegments(doc, ivaSegments, 7.5, ivaWidth) +
    (data.condicionIvaExportacion
      ? measure(doc, data.condicionIvaExportacion, { font: BOLD, size: 7.5, width: ivaWidth })
      : 0);
  const facts: Segment[][] = [
    [
      [BOLD, 'CUIT:  '],
      [FONT, formatCuit(data.emisor.cuit)],
    ],
    [
      [BOLD, 'Ingresos Brutos:  '],
      [FONT, data.emisor.iibb],
    ],
    [
      [BOLD, 'Fecha de Inicio de Actividades:  '],
      [FONT, formatDate(data.emisor.fechaInicioActividades)],
    ],
  ];
  const factsWidth = half - 20 * PX;
  const factHeights = facts.map((segments) => measureSegments(doc, segments, 7.5, factsWidth) + PX);
  const factsHeight = factHeights.reduce((sum, height) => sum + height, 0);
  const bottomHeight = Math.max(36 * PX, ivaHeight + 10 * PX, factsHeight + 8 * PX);
  let ivaY = bottomY + (bottomHeight - ivaHeight) / 2;

  ivaY += writeSegments(doc, ivaSegments, LEFT + 8 * PX, ivaY, { size: 7.5, width: ivaWidth });

  if (data.condicionIvaExportacion) {
    write(doc, data.condicionIvaExportacion, LEFT + 8 * PX, ivaY, { font: BOLD, size: 7.5, width: ivaWidth });
  }

  let factY = bottomY + (bottomHeight - factsHeight) / 2;

  facts.forEach((segments, index) => {
    writeSegments(doc, segments, LEFT + half + 10 * PX, factY, { align: 'right', size: 7.5, width: factsWidth });
    factY += factHeights[index] ?? 0;
  });
  line(doc, LEFT + half, bottomY, LEFT + half, bottomY + bottomHeight);
  box(doc, LEFT, y, WIDTH, topHeight + bottomHeight);

  return y + topHeight + bottomHeight + 6 * PX;
}

function receiverRows(data: InvoicePdfData): Segment[][] {
  const { receptor } = data;
  const gap = '    ';
  const document: Segment[] = [
    [BOLD, `${receptor.documentoTipo}: `],
    [FONT, `${formatDocument(receptor.documentoNro)}${gap}`],
    [BOLD, 'Condición frente al IVA: '],
    [FONT, receptor.condicionIva],
  ];

  if (data.condicionVenta) {
    const due = data.fechaVtoPago ? ` (Vencimiento: ${formatDate(data.fechaVtoPago)})` : '';

    document.push([FONT, gap], [BOLD, 'Cond. Venta: '], [FONT, `${data.condicionVenta}${due}`]);
  }

  const rows: Segment[][] = [
    [
      [BOLD, 'Apellido y nombre / Razón Social: '],
      [FONT, receptor.razonSocial],
    ],
    [
      [BOLD, 'Domicilio: '],
      [FONT, receptor.domicilio || '- -'],
    ],
    document,
  ];

  if (data.concepto >= 2 && data.fechaServicioDesde && data.fechaServicioHasta) {
    rows.push([
      [BOLD, 'Período facturado: '],
      [FONT, `${formatDate(data.fechaServicioDesde)} al ${formatDate(data.fechaServicioHasta)}`],
    ]);
  }

  return rows;
}

function drawReceiver(doc: Doc, data: InvoicePdfData, y: number): number {
  const x = LEFT + 8 * PX;
  const width = WIDTH - 16 * PX;
  let cursor = y + 6 * PX;

  for (const segments of receiverRows(data)) {
    cursor += writeSegments(doc, segments, x, cursor, { size: 8, width }) + 3 * PX;
  }

  cursor += 4 * PX - 3 * PX;
  line(doc, x, cursor, x + width, cursor);

  return cursor + 4 * PX + 4 * PX;
}

/** Columnas del detalle de la letra C: ancho (fracción de la página), alineación y valor de cada renglón. */
const C_COLUMNS: readonly {
  readonly align: Align;
  readonly label: string;
  readonly value: (item: InvoicePdfData['items'][number], data: InvoicePdfData) => string;
  readonly width: number;
}[] = [
  { align: 'left', label: 'Cantidad', value: (item) => `${item.cantidad} ${item.unidadMedida}`, width: 0.1 },
  { align: 'left', label: 'Producto / Servicio', value: (item) => item.descripcion, width: 0.3 },
  { align: 'right', label: 'Precio unit', value: (item) => formatMoney(item.precioUnitario), width: 0.13 },
  { align: 'right', label: '%Bonif.', value: (item) => `${item.bonificacion ?? 0}%`, width: 0.08 },
  {
    align: 'right',
    label: '$ Bonif.',
    value: (item, data) =>
      formatMoney(
        item.importeBonificacion ?? item.precioUnitario * item.cantidad * ((item.bonificacion ?? 0) / 100),
        data.moneda,
      ),
    width: 0.1,
  },
  { align: 'right', label: 'Subtotal', value: (item, data) => formatMoney(item.subtotal, data.moneda), width: 0.29 },
];

function drawItems(doc: Doc, data: InvoicePdfData, y: number): number {
  const size = 7.5;
  const padding = { bottom: 5 * PX, left: 4 * PX, right: 4 * PX, top: 5 * PX };

  doc.table({
    columnStyles: C_COLUMNS.map((column) => ({ align: { x: column.align, y: 'top' }, width: column.width * WIDTH })),
    data: [
      C_COLUMNS.map((column) => column.label),
      ...data.items.map((item) => C_COLUMNS.map((column) => column.value(item, data))),
    ],
    defaultStyle: {
      font: { size, src: FONT },
      padding,
      textOptions: { lineGap: lineMetrics(doc.font(FONT), size).gap },
    },
    // El encabezado se repite arriba de cada página nueva.
    headerRows: 1,
    position: { x: LEFT, y },
    rowStyles: (row: number) =>
      row === 0
        ? { backgroundColor: '#f2f2f2', border: 1, borderColor: 'black', font: { size, src: BOLD } }
        : { border: [0, 0, 0.5, 0], borderColor: '#eeeeee' },
  });

  return doc.y + 4 * PX;
}

interface SummaryLayout {
  readonly height: number;
  readonly observationsHeight: number;
  readonly wordsHeight: number;
}

const QR_SIZE = 65 * PX;
const ARCA_BLOCK_X = LEFT + QR_SIZE + 12 * PX;
const ARCA_DISCLAIMER =
  'Esta Administración Federal no se responsabiliza por los datos ingresados en el detalle de la operación.';
const ARCA_DISCLAIMER_STYLE: TextStyle = { font: ITALIC, size: 6.5, width: RIGHT - ARCA_BLOCK_X };

/** Alto del bloque de ARCA: logo, "Comprobante Autorizado" y la aclaración. */
function arcaBlockHeight(doc: Doc): number {
  return 44 * PX + 2 * PX + 8 * LINE_HEIGHT + 3 * PX + measure(doc, ARCA_DISCLAIMER, ARCA_DISCLAIMER_STYLE);
}
const TOTALS_WIDTH = WIDTH * 0.52;
const SUMMARY_SLACK = 5 * PX;

function words(data: InvoicePdfData): string {
  return `Son ${currencyName(data.moneda)} ${amountToWords(data.importeTotal)}`;
}

function layoutSummary(doc: Doc, data: InvoicePdfData): SummaryLayout {
  const wordsHeight = measure(doc, words(data), { size: 7, width: TOTALS_WIDTH });
  const observationsHeight = data.observaciones
    ? 3 * PX + measure(doc, `Observaciones: ${data.observaciones}`, { font: ITALIC, size: 6.5, width: WIDTH })
    : 0;
  const totals = 8 * LINE_HEIGHT + PX + 8 * PX + 11 * LINE_HEIGHT + 8 * PX + 2 * PX + wordsHeight;
  const cae = 8 * PX + Math.max(QR_SIZE, arcaBlockHeight(doc)) + 6 * PX + 8.5 * LINE_HEIGHT;

  return { height: totals + cae + observationsHeight, observationsHeight, wordsHeight };
}

/** El logo de ARCA de la plantilla (era un SVG con texto): "ARCA" y el nombre del organismo, centrados. */
function drawArcaLogo(doc: Doc, x: number, y: number): void {
  const scale = (120 / 220) * PX;
  const center = x + 110 * scale;
  const lines = [
    { baseline: 48, font: BOLD, size: 52, spacing: 2, text: 'ARCA' },
    { baseline: 64, font: FONT, size: 9.5, spacing: 0.8, text: 'AGENCIA DE RECAUDACIÓN' },
    { baseline: 76, font: FONT, size: 9.5, spacing: 0.8, text: 'Y CONTROL ADUANERO' },
  ];

  doc.fillColor('#3d3d3d');

  for (const entry of lines) {
    const size = entry.size * scale;
    const spacing = entry.spacing * scale;

    doc.font(entry.font).fontSize(size);

    const width = doc.widthOfString(entry.text, { characterSpacing: spacing });

    doc.text(entry.text, center - width / 2, y + entry.baseline * scale - (currentAscender(doc) / 1000) * size, {
      characterSpacing: spacing,
      lineBreak: false,
    });
  }

  doc.fillColor('black');
}

function drawQr(doc: Doc, data: InvoicePdfData, x: number, y: number): void {
  const matrix = qrMatrix(buildArcaQrUrl(data));
  const module = QR_SIZE / matrix.length;

  doc.fillColor('black');
  matrix.forEach((row, rowIndex) =>
    row.forEach((dark, colIndex) => {
      if (dark) {
        doc.rect(x + colIndex * module, y + rowIndex * module, module, module);
      }
    }),
  );
  doc.fill();
}

function drawSummary(doc: Doc, data: InvoicePdfData, y: number, layout: SummaryLayout): void {
  const x = RIGHT - TOTALS_WIDTH;
  const label = TOTALS_WIDTH * 0.6;
  const value = TOTALS_WIDTH * 0.4;
  let cursor = y;

  write(doc, 'Importe Neto Gravado:', x, cursor, { align: 'right', size: 8, width: label - 8 * PX });
  write(doc, formatMoney(data.importeNetoGravado, data.moneda), x + label, cursor, {
    align: 'right',
    size: 8,
    width: value,
  });
  cursor += 8 * LINE_HEIGHT + PX + 4 * PX;

  const totalHeight = 11 * LINE_HEIGHT + 8 * PX;

  box(doc, x, cursor, TOTALS_WIDTH, totalHeight);
  write(doc, 'Importe Total:', x + 6 * PX, cursor + 4 * PX, {
    align: 'right',
    font: BOLD,
    size: 11,
    width: label - 6 * PX - 8 * PX,
  });
  write(doc, formatMoney(data.importeTotal, data.moneda), x + label, cursor + 4 * PX, {
    align: 'right',
    font: BOLD,
    size: 11,
    width: value - 6 * PX,
  });
  cursor += totalHeight + 4 * PX + 2 * PX;
  write(doc, words(data), x, cursor, { align: 'right', size: 7, width: TOTALS_WIDTH });
  cursor += layout.wordsHeight + 8 * PX;

  // QR, logo de ARCA y la leyenda de comprobante autorizado.
  drawQr(doc, data, LEFT, cursor);

  drawArcaLogo(doc, ARCA_BLOCK_X, cursor);

  let blockY = cursor + 44 * PX + 2 * PX;

  blockY += write(doc, 'Comprobante Autorizado', ARCA_BLOCK_X, blockY, {
    font: ITALIC,
    size: 8,
    width: ARCA_DISCLAIMER_STYLE.width,
  });
  write(doc, ARCA_DISCLAIMER, ARCA_BLOCK_X, blockY + 3 * PX, ARCA_DISCLAIMER_STYLE);
  cursor += Math.max(QR_SIZE, arcaBlockHeight(doc)) + 6 * PX;
  writeSegments(
    doc,
    [[BOLD, `CAE N°: ${data.cae}    Fecha de Vto. de CAE: ${formatDate(data.caeFechaVencimiento)}`]],
    LEFT,
    cursor,
    { size: 8.5, width: WIDTH },
  );
  cursor += 8.5 * LINE_HEIGHT;

  if (data.observaciones) {
    write(doc, `Observaciones: ${data.observaciones}`, LEFT, cursor + 3 * PX, {
      color: '#333333',
      font: ITALIC,
      size: 6.5,
      width: WIDTH,
    });
  }
}

/**
 * El resumen (totales, QR y CAE) va entero y pegado al pie de la última página, como en la plantilla. Si no entra
 * debajo del detalle, pasa a una página nueva: no se corta entre dos.
 */
function placeSummary(doc: Doc, data: InvoicePdfData, y: number): void {
  const layout = layoutSummary(doc, data);

  if (y + layout.height + SUMMARY_SLACK > CONTENT_BOTTOM) {
    doc.addPage();
  }

  // Un poco de aire sobre el pie, como el ajuste de la plantilla: el último renglón no puede tocar el margen.
  drawSummary(doc, data, Math.max(CONTENT_BOTTOM - layout.height - SUMMARY_SLACK, MARGIN), layout);
}

function drawFooters(doc: Doc, firstPage: number, footerText: string | undefined): void {
  const range = doc.bufferedPageRange();
  const total = range.start + range.count - firstPage;

  for (let page = firstPage; page < range.start + range.count; page++) {
    doc.switchToPage(page);

    // Escribir en el margen de abajo sin que PDFKit agregue una página.
    const bottom = doc.page.margins.bottom;

    doc.page.margins.bottom = 0;

    const y = PAGE_HEIGHT - 25;

    line(doc, 0, y, PAGE_WIDTH, y, PX);
    doc
      .font(FONT)
      .fontSize(9 * PX)
      .fillColor('black');

    if (footerText) {
      doc.text(footerText, 20 * MM, y + 3 * PX + 1, { lineBreak: false });
    }

    doc.text(`Pág. ${page - firstPage + 1}/${total}`, 20 * MM, y + 3 * PX + 1, {
      align: 'right',
      lineBreak: false,
      width: PAGE_WIDTH - 40 * MM,
    });
    doc.page.margins.bottom = bottom;
  }
}

function drawCopy(doc: Doc, data: InvoicePdfData, options: InvoicePdfOptions, copy: string): void {
  let y = drawBanner(doc, copy, MARGIN);

  y = drawHeader(doc, data, options, y);
  y = drawReceiver(doc, data, y);
  y = drawItems(doc, data, y);
  placeSummary(doc, data, y);
}

/** Letras que esta versión sabe dibujar. */
const SUPPORTED_LETTERS: ReadonlySet<string> = new Set(['C']);

/**
 * Dibuja el PDF de un comprobante y devuelve sus bytes. No usa navegador ni red: el QR se arma con los datos del
 * comprobante. Con `options.copies`, una tanda de páginas por copia, cada una con su numeración.
 */
export async function generateInvoicePdf(data: InvoicePdfData, options: InvoicePdfOptions = {}): Promise<Buffer> {
  if (!SUPPORTED_LETTERS.has(data.cbteLetra)) {
    throw new Error(`Esta versión de @arcli/pdf solo dibuja comprobantes C (llegó la letra ${data.cbteLetra}).`);
  }

  const title = `${voucherTitle(data.cbteTipo, data.cbteDescripcion)} ${data.cbteLetra} ${formatVoucherNumber(
    data.puntoVenta,
    data.cbteDesde,
  )}`;
  const doc = new PDFDocument({
    autoFirstPage: false,
    bufferPages: true,
    info: { Author: data.emisor.razonSocial, Creator: 'arcli', Title: title },
    size: 'A4',
  });
  const fonts = options.fonts ?? STANDARD_FONTS;

  doc.registerFont(FONT, fonts.regular);
  doc.registerFont(BOLD, fonts.bold);
  doc.registerFont(ITALIC, fonts.italic);

  // La tabla de PDFKit vuelve a la fuente anterior por su origen (la ruta o el Buffer), no por el nombre registrado:
  // sin abrirlas antes así, decodifica la fuente de nuevo en cada celda.
  for (const source of [fonts.regular, fonts.bold, fonts.italic]) {
    doc.font(source);
  }

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const copies = options.copies?.length ? options.copies : ['ORIGINAL'];

  for (const copy of copies) {
    const firstPage = doc.bufferedPageRange().count;

    doc.addPage({ margins: { bottom: BOTTOM_MARGIN, left: MARGIN, right: MARGIN, top: MARGIN }, size: 'A4' });
    drawCopy(doc, data, options, copy);
    drawFooters(doc, firstPage, options.footerText);
  }

  doc.end();

  return done;
}
