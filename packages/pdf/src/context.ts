import type { PdfTheme } from './theme.js';

export type Doc = PDFKit.PDFDocument;
export type Align = 'center' | 'left' | 'right';

/** Un px de CSS (96 por pulgada) en puntos: las medidas de la plantilla original estaban en px. */
export const PX = 0.75;
export const MM = 72 / 25.4;

/** Las tres fuentes del tema. */
export type FontRole = 'bold' | 'italic' | 'regular';
export const FONT: FontRole = 'regular';
export const BOLD: FontRole = 'bold';
export const ITALIC: FontRole = 'italic';

const PAGE_SIZES = { A4: [595.28, 841.89], LEGAL: [612, 1008], LETTER: [612, 792] } as const;

export interface PageBox {
  readonly bottom: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly width: number;
  /** Ancho útil, entre los márgenes. */
  readonly inner: number;
}

/** Lo que necesita cada parte para dibujar. Con `dry`, solo mide: devuelve las mismas alturas sin dibujar nada. */
export interface Ctx {
  readonly doc: Doc;
  readonly dry: boolean;
  readonly page: PageBox;
  readonly theme: PdfTheme;
}

export function pageBox(theme: PdfTheme): PageBox {
  const [width, height] = PAGE_SIZES[theme.page.size];
  const margin = theme.page.margin * MM;

  return {
    bottom: height - theme.page.bottomMargin * MM,
    height,
    inner: width - 2 * margin,
    left: margin,
    right: width - margin,
    top: margin,
    width,
  };
}

export interface TextStyle {
  readonly align?: Align;
  readonly color?: string;
  readonly font?: FontRole;
  readonly size: number;
  readonly width: number;
}

/** Un renglón con partes en otra fuente ("Domicilio:" en negrita y el valor normal). */
export type Segment = readonly [font: FontRole, text: string];

/**
 * Activa una fuente del tema por su origen (ruta o Buffer), no por un nombre registrado: PDFKit guarda la fuente
 * abierta por su origen, y por nombre la vuelve a leer cada vez que se cambia de una a otra (y la tabla vuelve a la
 * anterior por su origen).
 */
export function useFont(ctx: Ctx, role: FontRole): Doc {
  const doc = ctx.doc.font(ctx.theme.fonts[role]);
  const { _font: font } = doc as unknown as { readonly _font: EmbeddedFont };

  // PDFKit 0.21 declara sin escalar el ancho del recuadro que va en vez de un carácter que la fuente no tiene: sin
  // esto, cada uno corre el resto del renglón y lo pisa con lo que sigue.
  if (font.widths) {
    font.widths[0] = font.font.getGlyph(0).advanceWidth * font.scale;
  }

  return doc;
}

/** Lo que se usa de la fuente incrustada de PDFKit, que no está en su API pública. */
interface EmbeddedFont {
  readonly font: { getGlyph(id: number): { readonly advanceWidth: number } };
  readonly scale: number;
  readonly widths?: number[];
}

/** La fuente activa de PDFKit: su ascendente y descendente (en milésimas del cuerpo) no están en la API pública. */
function currentFontBox(doc: Doc): { readonly ascender: number; readonly descender: number } {
  return (doc as unknown as { readonly _font: { readonly ascender: number; readonly descender: number } })._font;
}

/**
 * Lo que hay que agregarle a PDFKit para imitar el renglón de CSS con la fuente y el cuerpo activos: el espacio entre
 * renglones y cuánto bajar el primero (CSS reparte el interlineado arriba y abajo de la letra).
 */
function lineMetrics(ctx: Ctx, size: number): { readonly gap: number; readonly offset: number } {
  const { doc } = ctx;
  const { ascender, descender } = currentFontBox(doc.fontSize(size));
  const rowHeight = size * ctx.theme.lineHeight;

  return {
    gap: rowHeight - doc.currentLineHeight(true),
    offset: (rowHeight - ((ascender - descender) / 1000) * size) / 2,
  };
}

/** `text` cortado en los renglones que entran en el ancho, con el mismo corte que `write`. No pierde nada. */
export function wrapLines(ctx: Ctx, text: string, style: TextStyle): string[] {
  const { doc } = ctx;
  const { x, y } = doc;
  const lines: string[] = [];

  useFont(ctx, style.font ?? FONT).fontSize(style.size);
  // Es lo que hace `heightOfString`, que solo devuelve el alto: PDFKit no tiene una función pública para los renglones.
  (
    doc as unknown as {
      _text(text: string, x: number, y: number, options: object, onLine: (line: string) => void): void;
    }
  )._text(text, x, y, { height: Infinity, width: style.width }, (wrapped) => lines.push(wrapped.trimEnd()));
  doc.x = x;
  doc.y = y;

  return lines;
}

/** Alto del texto, en renglones del tema. */
export function measure(ctx: Ctx, text: string, style: TextStyle): number {
  useFont(ctx, style.font ?? FONT);

  return ctx.doc.heightOfString(text, { lineGap: lineMetrics(ctx, style.size).gap, width: style.width });
}

/** Alto de un renglón del tema con ese cuerpo. */
export function lineHeight(ctx: Ctx, size: number): number {
  return size * ctx.theme.lineHeight;
}

/** Escribe un texto que puede ocupar varios renglones y devuelve su alto. */
export function write(ctx: Ctx, text: string, x: number, y: number, style: TextStyle): number {
  const height = measure(ctx, text, style);

  if (!ctx.dry && text) {
    const { gap, offset } = lineMetrics(ctx, style.size);

    ctx.doc
      .fillColor(style.color ?? ctx.theme.colors.text)
      .text(text, x, y + offset, { align: style.align ?? 'left', lineGap: gap, width: style.width });
  }

  return height;
}

export function measureSegments(ctx: Ctx, segments: readonly Segment[], size: number, width: number): number {
  // Medido todo en negrita: si cambia el corte de renglón, sobra lugar en vez de faltar.
  return measure(ctx, segments.map(([, text]) => text).join(''), { font: BOLD, size, width });
}

/** Un renglón (o varios, si no entra) con partes en distintas fuentes. Devuelve su alto. */
function segmentsWidth(ctx: Ctx, segments: readonly Segment[], size: number): number {
  return segments.reduce((sum, [font, text]) => sum + useFont(ctx, font).fontSize(size).widthOfString(text), 0);
}

/**
 * Un renglón con partes en distintas fuentes. Alineado a la izquierda, corta en varios renglones si no entra; centrado
 * o a la derecha, va en uno solo si entra (PDFKit alinea cada parte por separado, así que se arma a mano) y si no,
 * vuelve a la izquierda. Devuelve su alto.
 */
export function writeSegments(
  ctx: Ctx,
  segments: readonly Segment[],
  x: number,
  y: number,
  style: Omit<TextStyle, 'font'>,
): number {
  const { doc } = ctx;
  const total = style.align && style.align !== 'left' ? segmentsWidth(ctx, segments, style.size) : Infinity;
  const oneLine = total <= style.width;
  const height = oneLine ? lineHeight(ctx, style.size) : measureSegments(ctx, segments, style.size, style.width);

  if (ctx.dry) {
    return height;
  }

  doc.fillColor(style.color ?? ctx.theme.colors.text);
  useFont(ctx, BOLD);

  const { gap, offset } = lineMetrics(ctx, style.size);

  if (oneLine) {
    let cursor = x + (style.width - total) * (style.align === 'center' ? 0.5 : 1);

    for (const [font, text] of segments) {
      const width = useFont(ctx, font).widthOfString(text);

      doc.text(text, cursor, y + offset, { lineBreak: false });
      cursor += width;
    }

    return height;
  }

  doc.x = x;
  doc.y = y + offset;
  segments.forEach(([font, text], index) => {
    useFont(ctx, font).text(text, { continued: index < segments.length - 1, lineGap: gap, width: style.width });
  });

  return height;
}

export function box(ctx: Ctx, x: number, y: number, width: number, height: number, fill?: string): void {
  if (ctx.dry) {
    return;
  }

  const { doc, theme } = ctx;

  if (fill) {
    doc.rect(x, y, width, height).fill(fill);
  }

  doc.lineWidth(theme.lines.border).strokeColor(theme.colors.border).rect(x, y, width, height).stroke();
}

export function line(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, width?: number, color?: string): void {
  if (ctx.dry) {
    return;
  }

  ctx.doc
    .lineWidth(width ?? ctx.theme.lines.border)
    .strokeColor(color ?? ctx.theme.colors.border)
    .moveTo(x1, y1)
    .lineTo(x2, y2)
    .stroke();
}
