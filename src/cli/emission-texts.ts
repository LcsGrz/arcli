export const NOTHING_EMITTED_NOTICE = 'No se emitió nada.';

/** Ctrl+C donde no se emite nada: una consulta, la configuracion. */
export const CANCELLED = 'Cancelado.';

/** Ctrl+C en una pregunta antes de emitir. Con algo ya emitido no se puede usar. */
export const CANCELLED_NOTICE = `${CANCELLED} ${NOTHING_EMITTED_NOTICE}`;

const ENVIRONMENT_NAME = { produccion: 'PRODUCCIÓN', testing: 'testing' } as const;

/** La pregunta antes de emitir, igual con flags y en el modo interactivo: siempre dice en que entorno se emite. */
export function formatEmissionQuestion(subject: string, environment: 'produccion' | 'testing'): string {
  return `¿Emitimos ${subject} en ${ENVIRONMENT_NAME[environment]}?`;
}

/** La misma, en un renglón que se puede cortar por la derecha: el entorno va primero, y con el importe. */
export const formatShortEmissionQuestion = (
  subject: string,
  environment: 'produccion' | 'testing',
  amount: string | undefined,
): string => `¿Emitimos en ${ENVIRONMENT_NAME[environment]} ${subject}${amount === undefined ? '' : ` por ${amount}`}?`;
