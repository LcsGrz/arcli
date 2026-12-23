import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import type { EmitDecisionSource } from '../../modules/emission/emit-decision';
import { isInteractiveTerminal } from '../interactive-terminal';

import { isWritten } from './written-flag';

/** `--dejar-pendiente`, en cada comando que emite. */
export const LEAVE_PENDING_FLAG = '--dejar-pendiente';
export const LEAVE_PENDING_FLAG_DESCRIPTION =
  'si ARCA no contesta antes de mandar el comprobante, dejarlo pendiente en esta computadora sin preguntar (arcli pendientes); si contesta, se emite';

/** Si se pidió. Con `--previsualizar`, que no emite, es un error de entrada (con `--revisar`, `readReviewFlag`). */
export function readLeavePendingFlag(command: Command): boolean {
  if (!isWritten(command, LEAVE_PENDING_FLAG)) {
    return false;
  }

  if (isWritten(command, '--previsualizar')) {
    throw new InputValidationError(
      `Usá \`${LEAVE_PENDING_FLAG}\` o \`--previsualizar\`, no los dos: \`--previsualizar\` no emite nada.`,
    );
  }

  return true;
}

/** Sin nada que pida emitir, hay alguien que confirme: una terminal, sin `--json`. */
export const willAskToEmit = (modeSource: EmitDecisionSource, json: boolean): boolean =>
  modeSource === 'default' && !json && isInteractiveTerminal();

/** El flag en una corrida que no va a emitir es un error de entrada, antes de hablar con ARCA. */
export function assertLeavePendingApplies(flag: boolean, willEmit: boolean): void {
  if (flag && !willEmit) {
    throw new InputValidationError(
      `\`${LEAVE_PENDING_FLAG}\` es para cuando se emite, y nada pide emitir. Sumá \`--emitir\` o sacalo.`,
    );
  }
}
