import { issuerLabel, shownIssuer } from '../lib/identity/run-issuer';

export const NOTHING_EMITTED_NOTICE = 'No se emitió nada.';

/** Ctrl+C donde no se emite nada: una consulta, la configuracion. */
export const CANCELLED = 'Cancelado.';

/** Ctrl+C en una pregunta antes de emitir. Con algo ya emitido no se puede usar. */
export const CANCELLED_NOTICE = `${CANCELLED} ${NOTHING_EMITTED_NOTICE}`;

/** Dónde y, con más de un CUIT, con cuál. */
export function whereText(environment: 'produccion' | 'testing'): string {
  const issuer = shownIssuer();
  const where = environment === 'produccion' ? 'PRODUCCIÓN' : 'testing';

  return `en ${where}${issuer ? ` con ${issuerLabel(issuer)}` : ''}`;
}

/** La pregunta antes de emitir, igual con flags y en el modo interactivo: siempre dice en que entorno se emite y, con mas de un CUIT, con cual. */
export const formatEmissionQuestion = (subject: string, environment: 'produccion' | 'testing'): string =>
  `¿Emitimos ${subject} ${whereText(environment)}?`;

/** La misma, con `--programar`: lo que se aprueba sale ese día sin volver a preguntar. */
export const formatScheduleQuestion = (environment: 'produccion' | 'testing'): string =>
  `¿Lo programamos ${whereText(environment)}?`;

/**
 * Para el cuadro de `arcli mcp`, en un renglón que se puede cortar por la derecha: el entorno va primero, y con el importe.
 * `when`: qué día sale, si es uno programado.
 */
export const formatShortQuestion = (
  verb: 'Cambiamos' | 'Cancelamos' | 'Emitimos' | 'Programamos',
  environment: 'produccion' | 'testing',
  { amount, subject, when }: { readonly amount: string | undefined; readonly subject: string; readonly when?: string },
): string => `¿${[verb, whereText(environment), subject, amount && `por ${amount}`, when].filter(Boolean).join(' ')}?`;
