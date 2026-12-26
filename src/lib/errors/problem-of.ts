import { InputValidationError } from './app-error';

/** El mensaje de la regla que `check` no pasa, o `true`: para preguntar de nuevo. Otro error sale tal cual. */
export function problemOf(check: () => unknown): string | true {
  try {
    check();

    return true;
  } catch (error) {
    if (error instanceof InputValidationError) {
      return error.message;
    }

    throw error;
  }
}
