import { normalizeEmail } from '../../lib/identity/email';

/** El puerto de siempre para mandar email: arranca sin cifrar y pasa a cifrado (STARTTLS) antes de la contraseña. */
export const DEFAULT_EMAIL_PORT = 587;

/** El otro puerto común: cifrado desde el primer byte. */
export const TLS_EMAIL_PORT = 465;

/** Los servidores de Google, para Gmail y las cuentas de trabajo: https://support.google.com/a/answer/176600 */
export const GMAIL_SERVER = 'smtp.gmail.com';

/** Donde se crea la contraseña de aplicación: https://support.google.com/accounts/answer/185833 */
export const GMAIL_APP_PASSWORDS_URL = 'https://myaccount.google.com/apppasswords';

export const GMAIL_APP_PASSWORD_STEPS: readonly string[] = [
  'Entrá a tu cuenta de Google y activá la verificación en 2 pasos, si no la tenés.',
  `Abrí ${GMAIL_APP_PASSWORDS_URL}`,
  'Escribí un nombre, por ejemplo ARCLI, y tocá Crear.',
  'Copiá las 16 letras que te muestra y pegalas acá.',
];

/** Los motivos que da Google de que no aparezca la opción. */
export const GMAIL_APP_PASSWORD_UNAVAILABLE =
  'Si Google no te deja crearla, puede ser porque la cuenta es de un trabajo o una escuela que no lo permite, o porque tiene la Protección avanzada.';

export const ACCOUNT_PASSWORD_NOTICE =
  'Eso parece ser la contraseña de tu cuenta. Acá va la de aplicación, que son 16 letras: te muestro cómo crearla.';

/**
 * Outlook.com ya no acepta usuario y contraseña desde otros programas (desde el 16/09/2024):
 * https://support.microsoft.com/office/c5d65390-9676-4763-b41f-d7986499a90d
 */
export const MICROSOFT_ACCOUNT_REASON =
  'Outlook y Hotmail ya no dejan mandar desde otros programas con una contraseña. Usá un email de Gmail o de otro proveedor.';

/** Microsoft 365: todavía depende de cada empresa. Las fechas, en docs/email.md. */
export const MICROSOFT_SERVER_NOTICE =
  'Microsoft está dejando de aceptar una contraseña para mandar emails desde otros programas: puede que no ande, o que deje de andar.';

export type EmailProvider = 'gmail' | 'microsoft';

/** El proveedor de una dirección personal. El de un dominio propio no se sabe por la dirección. */
export function emailProviderOf(email: string): EmailProvider | undefined {
  const domain = normalizeEmail(email)?.split('@')[1]?.toLowerCase() ?? '';

  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    return 'gmail';
  }

  return /^(?:hotmail|live|msn|outlook)\./.test(domain) ? 'microsoft' : undefined;
}

export const isGmailServer = (server: string): boolean => server.toLowerCase() === GMAIL_SERVER;

export const isMicrosoftServer = (server: string): boolean =>
  /(?:^|\.)(?:office365|outlook)\.com$/.test(server.toLowerCase());

/** Las 16 letras, sin los espacios con que las muestra Google; `undefined` si no tiene esa forma. */
export function parseGmailAppPassword(raw: string): string | undefined {
  const password = raw.replace(/\s/g, '');

  return /^[a-z]{16}$/i.test(password) ? password : undefined;
}
