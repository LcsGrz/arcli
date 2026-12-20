import PDFDocument from 'pdfkit';

import { generateInvoicePdf } from '../invoice.js';
import type { InvoicePdfData, InvoicePdfOptions } from '../types.js';

/** Un texto dibujado: en qué página (desde 1), qué dice y de qué color. */
export interface DrawnText {
  readonly color: string;
  readonly page: number;
  readonly text: string;
}

interface DocInternals {
  readonly _fillColor?: readonly [unknown, unknown];
  readonly _pageBuffer: readonly unknown[];
  readonly page: unknown;
}

/**
 * Genera el PDF y anota cada texto que se dibuja, con su página y su color. Es el "texto extraído" de las pruebas: el
 * PDF incrusta las fuentes como CID y su texto no se puede leer sin un parser.
 */
export async function generateAndRecord(
  data: InvoicePdfData,
  options: InvoicePdfOptions = {},
): Promise<{ readonly pdf: Buffer; readonly texts: readonly DrawnText[] }> {
  const prototype = PDFDocument.prototype as unknown as { text: (...args: unknown[]) => unknown };
  const original = prototype.text;
  const texts: DrawnText[] = [];

  prototype.text = function record(this: DocInternals, ...args: unknown[]) {
    const [text] = args;

    if (typeof text === 'string' && text.trim()) {
      texts.push({
        color: String(this._fillColor?.[0] ?? ''),
        page: this._pageBuffer.indexOf(this.page) + 1,
        text,
      });
    }

    return original.apply(this, args);
  };

  try {
    return { pdf: await generateInvoicePdf(data, options), texts };
  } finally {
    prototype.text = original;
  }
}

export function pageCount(pdf: Buffer): number {
  return pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0;
}
