import type { z } from 'zod';

import { InputValidationError } from '../../lib/errors/app-error';

/**
 * Lo que entra a una base local, validado en el borde del adaptador antes de abrirla (LIBRO-1, CLIENTES-1): uno
 * inválido lanza `InputValidationError` con los campos (`details.campos`, sus rutas), y no un CHECK crudo de SQLite.
 * Devuelve lo que dejó el esquema (con sus transformaciones).
 */
export function parseAtBoundary<T extends z.ZodType>(schema: T, value: unknown, subject: string): z.output<T> {
  const parsed = schema.safeParse(value);

  if (!parsed.success) {
    const fields = parsed.error.issues.map(({ message, path }) => `${path.join('.')} (${message})`).join(', ');

    throw new InputValidationError(`${subject} no es válido: ${fields}.`, {
      campos: parsed.error.issues.map(({ path }) => path.join('.')),
    });
  }

  return parsed.data;
}
