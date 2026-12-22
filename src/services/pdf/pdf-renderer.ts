import type { InvoicePdfMissingCharacters } from '@arcli/pdf';
import { createRequire } from 'node:module';

import { errorText } from '../../lib/files/file-error';
import { PdfError } from '../../modules/pdf/pdf.errors';
import type { InvoicePdfData, InvoicePdfOptions } from '../../modules/pdf/pdf.types';

/** Un PDF dibujado y los caracteres de sus datos que salieron como un recuadro. */
interface RenderedPdf {
  readonly bytes: Uint8Array;
  readonly missingCharacters: readonly InvoicePdfMissingCharacters[];
}

export interface PdfRenderer {
  render(data: InvoicePdfData, options: InvoicePdfOptions): Promise<RenderedPdf>;
}

/** Dibuja con `@arcli/pdf`. El paquete (PDFKit y las fuentes) se carga con el primer PDF, no al arrancar ARCLI. */
export const pdfRenderer: PdfRenderer = {
  render: async (data, options) => {
    try {
      const { findMissingCharacters, generateInvoicePdf } = await import('@arcli/pdf');

      return {
        bytes: await generateInvoicePdf(data, options),
        missingCharacters: findMissingCharacters(data, options),
      };
    } catch (error) {
      throw new PdfError('PDF_GENERATION_ERROR', `No se pudo generar el PDF: ${errorText(error)}`);
    }
  },
};

/** La versión de `@arcli/pdf` instalada con ARCLI. */
export function pdfRendererVersion(): string {
  return (createRequire(import.meta.url)('@arcli/pdf/package.json') as { readonly version: string }).version;
}
