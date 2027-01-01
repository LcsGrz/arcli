/**
 * Arma toda pregunta donde se escribe (texto, número, ruta o fecha): quien pregunta pasa solo el texto, y los dos puntos
 * y la aclaración (`hint`, "(Enter para omitirlo)") salen de acá. Una que ya pregunta ("¿Desde qué fecha?") no lleva dos
 * puntos. Aparte de prompts.ts para que los tests que reemplazan las preguntas muestren lo mismo que las de verdad.
 */
export function textQuestion(text: string, hint?: string): string {
  const question = hint ? `${text} ${hint}` : text;

  return text.startsWith('¿') || question.endsWith(':') ? question : `${question}:`;
}
