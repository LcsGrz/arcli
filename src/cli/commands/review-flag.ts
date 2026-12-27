import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';

import { EMAIL_FLAG } from './email-flags';
import { LEAVE_PENDING_FLAG } from './leave-pending-flag';
import { SCHEDULE_FLAG } from './schedule-flag.texts';
import { isWritten } from './written-flag';

/** `--revisar`, en cada comando de comprobante: A, B, C, FCE, recibos, la E y sus notas. */
export const REVIEW_FLAG = '--revisar';
export const REVIEW_FLAG_DESCRIPTION =
  'revisar el comprobante o el lote de --cargar con la misma validación que antes de emitir, sin emitir nada';
/** La E no acepta lotes. */
export const EXPORT_REVIEW_FLAG_DESCRIPTION =
  'revisar el comprobante con la misma validación que antes de emitir, sin emitir nada';

/**
 * Los flags que solo tienen sentido al emitir: con `--revisar`, que nunca emite, son un error de entrada y no se
 * ignoran. Como `--emitir` con `--previsualizar`, el mensaje nombra los dos.
 */
const FLAGS_ONLY_FOR_EMISSION = [
  '--emitir',
  '--previsualizar',
  '--exportar-pdf',
  '--pdf',
  EMAIL_FLAG,
  '--guardar-cliente',
  LEAVE_PENDING_FLAG,
  SCHEDULE_FLAG,
];

/**
 * Si se pidió `--revisar`. Con un flag que solo sirve al emitir es un error de entrada, antes de leer nada ni consultar
 * ARCA.
 */
export function readReviewFlag(command: Command): boolean {
  if (!isWritten(command, REVIEW_FLAG)) {
    return false;
  }

  const flag = FLAGS_ONLY_FOR_EMISSION.find((candidate) => isWritten(command, candidate));

  if (flag) {
    throw new InputValidationError(
      `Usá \`--revisar\` o \`${flag}\`, no los dos: \`--revisar\` revisa sin emitir nada.`,
    );
  }

  return true;
}
