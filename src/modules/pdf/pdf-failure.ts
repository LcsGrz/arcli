import { debugError } from '../../lib/debug/debug-error';
import { AppError } from '../../lib/errors/app-error';
import { describeFileError, errorText } from '../../lib/files/file-error';

import { PdfError } from './pdf.errors';
import type { PdfOutcome } from './pdf.types';

export function toPdfFailure(error: unknown): Extract<PdfOutcome, { error: unknown }> {
  debugError(error);

  if (error instanceof PdfError) {
    return { error: { code: error.code, message: error.message, suggestion: error.suggestion } };
  }

  if (error instanceof AppError) {
    return { error: { code: error.code, message: error.message } };
  }

  const fileError = describeFileError(error);

  if (fileError) {
    return { error: { code: 'PDF_GENERATION_ERROR', ...fileError } };
  }

  return { error: { code: 'PDF_GENERATION_ERROR', message: errorText(error) } };
}
