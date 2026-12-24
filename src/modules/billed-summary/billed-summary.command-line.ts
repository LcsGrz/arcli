import type { ArcliEnvironment } from '../config/config.schemas';

/** Lo que se puede pedir de `arcli resumen`. */
export interface SummaryCommand {
  readonly anterior: boolean;
  /** Solo si no es el de la config: así va a la misma base. */
  readonly environment?: ArcliEnvironment;
  readonly todoImportado?: boolean;
}

export function buildSummaryCommand({ anterior, environment, todoImportado }: SummaryCommand): string {
  return [
    'arcli resumen',
    ...(anterior ? ['--anterior'] : []),
    ...(todoImportado ? ['--todo-importado'] : []),
    ...(environment === undefined ? [] : [`--${environment}`]),
  ].join(' ');
}
