import type { Command } from 'commander';

import { arcaDateToInstant, formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { InputValidationError } from '../../lib/errors/app-error';
import type { Clock } from '../../lib/time/clock';
import type { EmitDecisionSource } from '../../modules/emission/emit-decision';
import { systemClock } from '../../services/time/system-clock';
import { isInteractiveTerminal } from '../interactive-terminal';

import { LEAVE_PENDING_FLAG } from './leave-pending-flag';
import { SCHEDULE_FLAG } from './schedule-flag.texts';
import { isWritten } from './written-flag';

export interface Schedule {
  /** El de ese día: con él se lee y se muestra el comprobante, así las fechas se cuentan desde ahí. */
  readonly clock: Clock;
  /** `yyyymmdd`. */
  readonly para: string;
}

/** Para cuándo se pidió. Con un flag que no emite, o con una fecha que ya pasó, es un error de entrada. */
export function readScheduleFlag(command: Command): Schedule | undefined {
  if (!isWritten(command, SCHEDULE_FLAG)) {
    return undefined;
  }

  const other = ['--previsualizar', LEAVE_PENDING_FLAG].find((flag) => isWritten(command, flag));

  if (other) {
    throw new InputValidationError(`Usá \`${SCHEDULE_FLAG}\` o \`${other}\`, no los dos.`);
  }

  const { programar } = command.optsWithGlobals<{ readonly programar: string }>();
  const now = systemClock.now();
  const para = parseDateInputAsArcaDate(programar, 'day', now);

  if (para < formatDateAsArcaDate(now)) {
    throw new InputValidationError(
      `El ${formatArcaDateAsArgentineDate(para)} ya pasó: \`${SCHEDULE_FLAG}\` lleva la fecha de hoy o una posterior.`,
    );
  }

  return { clock: { now: () => arcaDateToInstant(para) }, para };
}

/**
 * Si hay que preguntar. `--emitir` (o `"emitir": true` del archivo) es el permiso; el `emitir` de la config no alcanza: es
 * de lo que se emite en el momento. Sin permiso ni quien lo dé, es un error.
 */
export function asksToSchedule(
  {
    emit,
    isBatch,
    modeSource,
  }: { readonly emit: boolean; readonly isBatch: boolean; readonly modeSource: EmitDecisionSource },
  json: boolean,
): boolean {
  if (isBatch) {
    throw new InputValidationError(
      `\`${SCHEDULE_FLAG}\` va con un solo comprobante: con un lote, programalos de a uno.`,
    );
  }

  if (modeSource !== 'default' && emit) {
    return false;
  }

  if (modeSource !== 'default' || json || !isInteractiveTerminal()) {
    throw new InputValidationError(
      `Para programarlo sin que te preguntemos falta \`--emitir\`: ese día se emite con lo que muestra la vista previa. No se programó nada.`,
    );
  }

  return true;
}
