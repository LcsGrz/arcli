/** Un problema de la entrada, listo para mostrar: etiqueta en castellano, mensaje y ruta con la clave del JSON. */
export interface InputIssue {
  readonly label: string;
  readonly mensaje: string;
  readonly ruta: readonly string[];
}

/**
 * Un valor que no cumple su regla, igual en un flag, en el JSON de `--cargar` y en el asistente: el dato, el valor y el
 * motivo, que sale de la regla en `src/lib`. Sin `value`, si ya se ve (la pregunta del asistente).
 */
export function describeInvalidInput(subject: string, reason: string, value?: number | string): string {
  const written = value === undefined ? '' : ` "${value}"`;

  return `${subject}${written} no es ${subject.startsWith('La ') ? 'válida' : 'válido'}: ${reason}.`;
}

/** El mensaje de una entrada que no paso el esquema, si el dominio no da el suyo. */
export const INPUT_ISSUES_MESSAGE = 'Hay parámetros inválidos o incompletos en la entrada.';
