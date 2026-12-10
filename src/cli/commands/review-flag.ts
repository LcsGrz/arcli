import type { Command } from 'commander';

import { assertReviewWithoutEmissionFlags } from '../../modules/billing/voucher-review';

/** `--revisar`, en cada comando de comprobante: A, B, C, FCE, recibos, la E y sus notas. */
export const REVIEW_FLAG = '--revisar';
export const REVIEW_FLAG_DESCRIPTION =
  'revisar el comprobante o el lote de --cargar con la misma validación que antes de emitir, sin emitir nada';

/** Si quien corre el comando escribió ese flag (un default no cuenta). */
function isWritten(command: Command, flag: string): boolean {
  const option = command.options.find((candidate) => candidate.long === flag);

  return option !== undefined && command.getOptionValueSource(option.attributeName()) === 'cli';
}

/**
 * Si se pidió `--revisar`. Con un flag que solo sirve al emitir (`--emitir`, `--previsualizar`, `--exportar-pdf`,
 * `--pdf`, `--guardar-cliente`) es un error de entrada, antes de leer nada ni consultar ARCA.
 */
export function readReviewFlag(command: Command): boolean {
  if (!isWritten(command, REVIEW_FLAG)) {
    return false;
  }

  assertReviewWithoutEmissionFlags((flag) => isWritten(command, flag));

  return true;
}
