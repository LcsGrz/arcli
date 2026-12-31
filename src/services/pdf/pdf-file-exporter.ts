import { interruptedPdfError } from '../../modules/pdf/pdf.errors';
import { mapBillingResultToPdfData, mapExportResultToPdfData } from '../../modules/pdf/pdf-data.mapper';
import type { PdfExporter } from '../../modules/pdf/pdf-generation';

import { writeVoucherPdf } from './pdf-exporter';
import type { PdfRenderer } from './pdf-renderer';

/** El exportador de siempre: dibuja con `renderer` y guarda en `folder`, sin pisar un archivo existente. */
export function createPdfFileExporter(options: {
  readonly folder: string;
  readonly renderer: PdfRenderer;
  /** Abortado mientras se dibujaba, no se escribe el archivo: ya se informo como no generado. */
  readonly signal?: AbortSignal;
}): PdfExporter {
  const renderer: PdfRenderer = {
    render: async (...args) => {
      const rendered = await options.renderer.render(...args);

      if (options.signal?.aborted) {
        throw interruptedPdfError();
      }

      return rendered;
    },
  };
  const { folder } = options;

  return {
    export: async (voucher, config) =>
      voucher.family === 'billing'
        ? writeVoucherPdf(
            { config, extras: voucher.extras, folder, renderer, result: voucher.result },
            mapBillingResultToPdfData,
          )
        : writeVoucherPdf({ config, folder, renderer, result: voucher.result }, mapExportResultToPdfData),
  };
}
