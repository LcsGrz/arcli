/**
 * Ctrl+C dentro de un prompt de @inquirer, o en una espera del asistente (`promptCancellation` de la app CLI). Está en
 * `lib` para que el núcleo, que ataja los errores de una consulta para seguir sin ella, lo deje pasar sin depender de la
 * app.
 */
export function isPromptCancellation(error: unknown): boolean {
  return error instanceof Error && error.name === 'ExitPromptError';
}
