import { vi } from 'vitest';

import type { InvoicePdfData, InvoicePdfOptions } from '../modules/pdf/pdf.types';
import { pdfRenderer } from '../services/pdf/pdf-renderer';

/** Cambia el dibujo de los PDF por `render`, que devuelve los bytes: el test mira los datos y no el archivo. */
export function mockPdfRender(render: (data: InvoicePdfData, options: InvoicePdfOptions) => Promise<Uint8Array>): void {
  vi.spyOn(pdfRenderer, 'render').mockImplementation(async (data, options) => ({
    bytes: await render(data, options),
    missingCharacters: [],
  }));
}
