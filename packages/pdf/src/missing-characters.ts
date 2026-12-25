import PDFDocument from 'pdfkit';

import { resolveTheme } from './theme.js';
import type { InvoicePdfData, InvoicePdfMissingCharacters, InvoicePdfOptions } from './types.js';

/** Lo que se usa de la fuente abierta por PDFKit, que no está en su API pública. */
interface OpenFont {
  readonly font: { hasGlyphForCodePoint(codePoint: number): boolean };
}

/** Los saltos de renglón y lo que no se ve, como el selector que sigue a ™ en `™️`: no dejan un recuadro. */
const UNDRAWN = /[\n\r\p{Default_Ignorable_Code_Point}]/u;

const CHARACTERS = new Intl.Segmenter('es', { granularity: 'grapheme' });

/** Cada texto de los datos con su camino: `receptor.razonSocial`, `items.0.descripcion`. */
function textsOf(value: unknown, path: readonly string[] = []): Array<readonly [field: string, text: string]> {
  if (typeof value === 'string') {
    return [[path.join('.'), value]];
  }

  return value !== null && typeof value === 'object'
    ? Object.entries(value).flatMap(([key, entry]) => textsOf(entry, [...path, key]))
    : [];
}

/**
 * Los caracteres de los datos que las fuentes del tema no tienen: en el PDF salen como un recuadro. Uno por texto que
 * tenga alguno, sin repetir, y como se ven (una familia de emojis es uno solo). Vacío si se dibujan todos.
 */
export function findMissingCharacters(
  data: InvoicePdfData,
  options: Pick<InvoicePdfOptions, 'theme'> = {},
): InvoicePdfMissingCharacters[] {
  const texts = textsOf(data);

  // Las fuentes por defecto tienen todo Latin-1: con los textos de siempre no hace falta abrirlas.
  if (options.theme?.fonts === undefined && texts.every(([, text]) => /^[\n\r\x20-\x7e\xa0-\xff]*$/.test(text))) {
    return [];
  }

  const doc = new PDFDocument({ autoFirstPage: false });
  const fonts = Object.values(resolveTheme(options.theme).fonts).map(
    (source) => (doc.font(source) as unknown as { readonly _font: OpenFont })._font.font,
  );
  const isMissing = (character: string) =>
    [...character].some(
      (point) => !UNDRAWN.test(point) && !fonts.every((font) => font.hasGlyphForCodePoint(point.codePointAt(0) ?? 0)),
    );

  return texts.flatMap(([field, text]) => {
    const characters = [...CHARACTERS.segment(text)].map(({ segment }) => segment).filter(isMissing);

    return characters.length > 0 ? [{ characters: [...new Set(characters)], field }] : [];
  });
}
