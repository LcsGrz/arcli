import type { Command } from 'commander';

import { arcaDateToInstant, formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { parseDateInputAsArcaDate } from '../../lib/dates/relative-date';
import { InputValidationError } from '../../lib/errors/app-error';
import type { Clock } from '../../lib/time/clock';
import type { MonthlyRate } from '../../modules/billing/billing.currency';
import type { EmitDecisionSource } from '../../modules/emission/emit-decision';
import { MONTHLY } from '../../modules/pending/scheduled-series';
import { systemClock } from '../../services/time/system-clock';
import { isInteractiveTerminal } from '../interactive-terminal';

import { LEAVE_PENDING_FLAG } from './leave-pending-flag';
import { REPEAT_FLAG, SCHEDULE_FLAG } from './schedule-flag.texts';
import { isWritten } from './written-flag';

export interface Schedule {
  /** El de ese día: con él se lee y se muestra el comprobante, así las fechas se cuentan desde ahí. */
  readonly clock: Clock;
  /** Si se repite: la cotización de la vista previa es la de hoy, de referencia. */
  readonly monthlyRate?: MonthlyRate;
  /** Todos los meses. */
  readonly repeats: boolean;
}

/** Si se pidió `--repetir`. Una nota ajusta un comprobante: no se repite. */
function readRepeatFlag(command: Command, isNote: boolean): boolean {
  if (!isWritten(command, REPEAT_FLAG)) {
    return false;
  }

  if (isNote) {
    throw new InputValidationError(`\`${REPEAT_FLAG}\` no va con notas de crédito ni de débito.`);
  }

  if (!isWritten(command, SCHEDULE_FLAG)) {
    throw new InputValidationError(`\`${REPEAT_FLAG}\` va con \`${SCHEDULE_FLAG}\`, que dice qué día sale el primero.`);
  }

  assertMonthly(command);

  return true;
}

/** Cada cuánto se repite: hay un solo valor. */
export function assertMonthly(command: Command): void {
  const { repetir } = command.optsWithGlobals<{ readonly repetir: string }>();

  if (repetir.trim().toLowerCase() !== MONTHLY) {
    throw new InputValidationError(
      `"${repetir}" no es válido en \`${REPEAT_FLAG}\`: por ahora se repite solo todos los meses, con \`${MONTHLY}\`.`,
    );
  }
}

/** Para cuándo se pidió. Con un flag que no emite, o con una fecha que ya pasó, es un error de entrada. */
export function readScheduleFlag(command: Command, isNote: boolean): Schedule | undefined {
  const repeats = readRepeatFlag(command, isNote);

  if (!isWritten(command, SCHEDULE_FLAG)) {
    return undefined;
  }

  const other = ['--previsualizar', LEAVE_PENDING_FLAG].find((flag) => isWritten(command, flag));

  if (other) {
    throw new InputValidationError(`Usá \`${SCHEDULE_FLAG}\` o \`${other}\`, no los dos.`);
  }

  const { programar } = command.optsWithGlobals<{ readonly programar: string }>();
  const now = systemClock.now();
  const para = readScheduleDay(programar, now);

  return { clock: clockOfDay(para), monthlyRate: monthlyRateFor(repeats, now), repeats };
}

/** El día en que sale, `yyyymmdd`, escrito como las demás fechas. Uno que ya pasó es un error de entrada. */
export function readScheduleDay(value: string, now: Date): string {
  const para = parseDateInputAsArcaDate(value, 'day', now);

  if (para < formatDateAsArcaDate(now)) {
    throw new InputValidationError(
      `El ${formatArcaDateAsArgentineDate(para)} ya pasó: \`${SCHEDULE_FLAG}\` lleva la fecha de hoy o una posterior.`,
    );
  }

  return para;
}

/** Lo que se repite va con la cotización oficial de cada mes: la de la vista previa, de `now`, es de referencia. */
export const monthlyRateFor = (repeats: boolean, now: Date): MonthlyRate | undefined =>
  repeats ? { referenceDay: formatDateAsArcaDate(now) } : undefined;

/** El reloj de ese día: con él se lee y se muestra lo programado. */
export const clockOfDay = (day: string): Clock => ({ now: () => arcaDateToInstant(day) });

/** `--programar` con un array, aunque tenga un solo comprobante. */
export const batchScheduleError = (namesOptions = true): InputValidationError =>
  new InputValidationError(
    namesOptions
      ? `\`${SCHEDULE_FLAG}\` va con un solo comprobante: con un lote, programalos de a uno.`
      : 'Se programa de a un comprobante: cargá un archivo con uno solo, sin lista.',
  );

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
    throw batchScheduleError();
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
