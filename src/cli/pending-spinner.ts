import { startSpinner } from './spinner';

/**
 * Como `withSpinner`, para algo que puede no consultar nada: el spinner arranca recien si `run` sigue pendiente, asi sin
 * consultas a ARCA no parpadea. Se detiene siempre, tambien si falla, antes de devolver. Sin texto, no hay spinner.
 * `run` recibe con que cambiarle el texto (la base tomada): si todavia no arranco, arranca con el ultimo.
 */
export async function withPendingSpinner<T>(
  text: string | null,
  run: (setText: (text: string) => void) => Promise<T>,
): Promise<T> {
  if (text === null) {
    return run(() => undefined);
  }

  let spinner: ReturnType<typeof startSpinner> = null;
  let current = text;
  const timer = setTimeout(() => {
    try {
      spinner = startSpinner(current);
    } catch {
      // Un error dentro del timer tumbaria el proceso: sin spinner, la consulta sigue.
    }
  }, 0);

  try {
    return await run((next) => {
      current = next;

      if (spinner) {
        spinner.text = next;
      }
    });
  } finally {
    clearTimeout(timer);
    (spinner as ReturnType<typeof startSpinner>)?.stop();
  }
}
