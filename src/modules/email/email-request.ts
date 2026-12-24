import { z } from 'zod';

import { InputValidationError } from '../../lib/errors/app-error';
import { normalizeEmail } from '../../lib/identity/email';
import { toSingleLine } from '../../lib/text/single-line';

import type { EmailOutcome } from './email.types';
import { assertEmailTemplate } from './email-template';

/** La clave `"email"` de `--cargar`; las direcciones las controla `resolveVoucherEmail`, como las del flag. */
export const emailJsonSchema = z.union([z.string(), z.array(z.string())], {
  error: 'tiene que ser un email ("ana@ejemplo.com") o una lista de emails',
});

/** Lo del email en la entrada de un comprobante, de cualquier familia. */
export interface VoucherEmailInput {
  /** A quiénes se manda, todos en el mismo email. */
  readonly email?: readonly string[];
  /** El asunto propio, con variables; sin él, el de `email.asunto` o el de ARCLI. */
  readonly emailSubject?: string;
}

function parseRecipients(written: string | readonly string[]): string[] {
  const parts = [written].flat().flatMap((value) => value.split(','));

  if (parts.every((part) => !part.trim())) {
    throw new InputValidationError('Falta a qué dirección mandar el email: `--email nombre@dominio.com`.');
  }

  const recipients = new Map<string, string>();

  for (const part of parts) {
    const email = normalizeEmail(part);

    if (!email) {
      throw new InputValidationError(
        `"${toSingleLine(part)}" no es un email válido para mandar el comprobante: tiene que ser como nombre@dominio.com. Si son varios, separalos con comas.`,
      );
    }

    // Repetida, aunque cambien las mayúsculas, llega una vez.
    recipients.set(email.toLowerCase(), recipients.get(email.toLowerCase()) ?? email);
  }

  return [...recipients.values()];
}

/** Un asunto o un cuerpo propios sin espacios a los costados: no puede quedar vacío ni usar una variable que no existe. */
export function parseEmailTemplate(written: string, subject: string): string {
  const template = written.trim();

  if (!template) {
    throw new InputValidationError(`${subject} no puede estar vacío.`);
  }

  assertEmailTemplate(template);

  return template;
}

/**
 * Lo escrito en `--email` y `--asunto` (o `"email"` y `"asunto"`), controlado antes de hablar con ARCA. Con un email va
 * siempre el PDF, diga lo que diga la config; pedir los dos y que no haya PDF es un error.
 */
export function resolveVoucherEmail(written: {
  readonly asunto?: string;
  readonly email?: string | readonly string[];
  readonly pdf?: boolean;
}): VoucherEmailInput & { readonly pdf?: boolean } {
  const emailSubject =
    written.asunto === undefined ? undefined : parseEmailTemplate(written.asunto, 'El asunto del email');

  if (written.email === undefined) {
    return { emailSubject, pdf: written.pdf };
  }

  const email = parseRecipients(written.email);

  if (written.pdf === false) {
    throw new InputValidationError(
      'El email lleva el PDF del comprobante: usá `--email` o `--sin-pdf` (en el JSON, "email" o "pdf": false), no los dos.',
    );
  }

  return { email, emailSubject, pdf: true };
}

/** Lo del email en el resultado de un comprobante que todavía no se mandó. */
export function unsentEmail({ email }: VoucherEmailInput): { readonly email?: EmailOutcome } {
  return email ? { email: { sent: false, to: email } } : {};
}

/** Los flags que piden ese email, para el comando equivalente. */
export function voucherEmailFlags({ email, emailSubject }: VoucherEmailInput): string[] {
  return [
    ...(email ? ['--email', email.join(',')] : []),
    ...(emailSubject === undefined ? [] : ['--asunto', emailSubject]),
  ];
}

/** Los avisos del email de un comprobante, antes de emitirlo. Ninguno frena la emisión. */
export function voucherEmailWarnings(
  { email, emailSubject }: VoucherEmailInput,
  options: {
    /** Se emite, o hay quien lo confirme. */
    readonly emits: boolean;
    /** Lo que falta para poder mandar (`describeEmailGap`). */
    readonly gap: () => string | undefined;
  },
): string[] {
  if (!email) {
    return emailSubject === undefined
      ? []
      : ['El asunto se usa solo con `--email` o "email": no se manda ningún email.'];
  }

  const gap = options.gap();

  return [
    ...(options.emits ? [] : ['El email se manda solo al emitir: ahora no sale ninguno.']),
    ...(gap
      ? [`${gap} Se puede emitir igual, pero el email no va a salir. Configuralo con \`arcli email configurar\`.`]
      : []),
  ];
}
