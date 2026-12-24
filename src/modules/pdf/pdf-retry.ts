import { issuedVoucherCommand, type IssuedVoucherRef } from './issued-command';
import type { PdfOutcome } from './pdf.types';

/** El PDF que falló al emitir, con cómo generarlo después: el comprobante ya está emitido y no hay que repetirlo. */
export function withPdfRetry(outcome: PdfOutcome, issued: IssuedVoucherRef): PdfOutcome {
  const command = issuedVoucherCommand('pdf generar', issued);

  if (!('error' in outcome) || !command) {
    return outcome;
  }

  const { suggestion } = outcome.error;

  return {
    error: {
      ...outcome.error,
      suggestion: suggestion ? `${suggestion}\nDespués, generalo con \`${command}\`.` : `Generalo con \`${command}\`.`,
    },
  };
}
