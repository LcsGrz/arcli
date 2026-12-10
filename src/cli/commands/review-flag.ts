import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';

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
const FLAGS_ONLY_FOR_EMISSION = ['--emitir', '--previsualizar', '--exportar-pdf', '--pdf', '--guardar-cliente'];

/** Si quien corre el comando escribió ese flag (un default no cuenta). */
function isWritten(command: Command, flag: string): boolean {
  const option = command.options.find((candidate) => candidate.long === flag);

  return option !== undefined && command.getOptionValueSource(option.attributeName()) === 'cli';
}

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
