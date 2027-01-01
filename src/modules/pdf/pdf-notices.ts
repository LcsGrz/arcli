import { missingCharacterNotices } from './missing-characters';
import type { PdfOutcome } from './pdf.types';
import { missingAccountNotices } from './pdf-payment-account';

/** Todo lo que hay que mirar en un PDF recién hecho, igual en todas las salidas. Vacío si salió completo o no hay PDF. */
export function pdfNotices(outcome: PdfOutcome | undefined): string[] {
  return [...missingAccountNotices(outcome), ...missingCharacterNotices(outcome)];
}
