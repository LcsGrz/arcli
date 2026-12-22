import type { PdfOutcome } from './pdf.types';

interface IssuedForPdf {
  readonly environment: 'produccion' | 'testing';
  readonly number: number | null | undefined;
  readonly pointOfSale: number;
  readonly shortcut: string;
}

/**
 * El PDF que falló al emitir, con cómo generarlo después: el comprobante ya está emitido y no hay que repetirlo. Sin
 * número no hay comando que darle.
 */
export function withPdfRetry(
  outcome: PdfOutcome,
  { environment, number, pointOfSale, shortcut }: IssuedForPdf,
): PdfOutcome {
  if (!('error' in outcome) || !number) {
    return outcome;
  }

  const command = `\`arcli pdf generar ${shortcut} ${number} --pv ${pointOfSale} --${environment}\``;
  const { suggestion } = outcome.error;

  return {
    error: {
      ...outcome.error,
      suggestion: suggestion ? `${suggestion}\nDespués, generalo con ${command}.` : `Generalo con ${command}.`,
    },
  };
}
