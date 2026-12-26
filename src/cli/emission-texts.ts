import { issuerLabel, shownIssuer } from '../lib/identity/run-issuer';

export const NOTHING_EMITTED_NOTICE = 'No se emitió nada.';

/** Ctrl+C donde no se emite nada: una consulta, la configuracion. */
export const CANCELLED = 'Cancelado.';

/** Ctrl+C en una pregunta antes de emitir. Con algo ya emitido no se puede usar. */
export const CANCELLED_NOTICE = `${CANCELLED} ${NOTHING_EMITTED_NOTICE}`;

/** La pregunta antes de emitir, igual con flags y en el modo interactivo: siempre dice en que entorno se emite y, con mas de un CUIT, con cual. */
export function formatEmissionQuestion(subject: string, environment: 'produccion' | 'testing'): string {
  const issuer = shownIssuer();
  const where = environment === 'produccion' ? 'PRODUCCIÓN' : 'testing';

  return `¿Emitimos ${subject} en ${where}${issuer ? ` con ${issuerLabel(issuer)}` : ''}?`;
}
