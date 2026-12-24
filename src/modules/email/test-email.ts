import type { EmailMessage } from './email.types';

/** El email de prueba: un texto fijo, sin datos de ningún comprobante. */
export function buildTestEmail(to: string): EmailMessage {
  return {
    subject: 'Email de prueba de ARCLI',
    text: 'Si te llegó este email, ARCLI ya puede mandar desde esta cuenta.\n\nEs solo una prueba: no hace falta que contestes.\n',
    to: [to],
  };
}
