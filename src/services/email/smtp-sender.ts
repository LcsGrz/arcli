import { EMAIL_CONNECT_TIMEOUT_MS, EMAIL_SOCKET_TIMEOUT_MS } from '../../lib/time/times';
import { type EmailFailure, emailFailure } from '../../modules/email/email.errors';
import type { EmailSender } from '../../modules/email/email.types';
import { usesDirectTls } from '../../modules/email/email-account';

/** Lo que trae un error de nodemailer: https://nodemailer.com/errors */
interface SmtpError {
  readonly code?: string;
  /** El del sistema o de OpenSSL que nodemailer tapó con el suyo. */
  readonly originalCode?: string;
  readonly timeoutType?: string;
}

/** Los de Node al verificar un certificado: vencido, de otro nombre o firmado por alguien que no se conoce. */
const CERTIFICATE_ERROR = /CERT|ISSUER|LEAF_SIGNATURE/;

function classifyFailure({ code = '', originalCode = '', timeoutType }: SmtpError): EmailFailure {
  if (CERTIFICATE_ERROR.test(originalCode)) {
    return 'certificado';
  }

  if (code === 'ETLS' || originalCode.startsWith('ERR_SSL')) {
    return 'sin-cifrado';
  }

  switch (code) {
    case 'EAUTH':
    case 'ENOAUTH':
      return 'contrasena';
    case 'EDNS':
      return 'servidor-inexistente';
    case 'ESOCKET':
      return 'sin-conexion';
    case 'ETIMEDOUT':
      return timeoutType === 'SOCKET_TIMEOUT' ? 'cortado' : 'sin-respuesta';
    case 'ECONNECTION':
      return 'cortado';
    case 'EENVELOPE':
    case 'EMESSAGE':
      return 'rechazado';
    default:
      return 'desconocido';
  }
}

/** Manda por SMTP con nodemailer, que se carga con el primer email. Sin cifrado o con un certificado malo, no manda. */
export const smtpSender: EmailSender = {
  send: async (account, { subject, text, to }, signal) => {
    const { createTransport } = await import('nodemailer');
    const transport = createTransport({
      auth: { pass: account.password, user: account.user },
      connectionTimeout: EMAIL_CONNECT_TIMEOUT_MS,
      greetingTimeout: EMAIL_CONNECT_TIMEOUT_MS,
      host: account.server,
      port: account.port,
      // Con `secure`, cifrado desde el principio; si no, `requireTLS` corta si el servidor no pasa a cifrado.
      requireTLS: true,
      secure: usesDirectTls(account.port),
      socketTimeout: EMAIL_SOCKET_TIMEOUT_MS,
      // Explícito: gana sobre `NODE_TLS_REJECT_UNAUTHORIZED=0`.
      tls: { rejectUnauthorized: true },
    });

    try {
      // Como objeto: una dirección con coma no se parte en dos.
      await transport.sendMail({
        from: { address: account.sender, name: '' },
        signal,
        subject,
        text,
        to: { address: to, name: '' },
      });
    } catch (error) {
      signal?.throwIfAborted();

      throw emailFailure(classifyFailure(error as SmtpError), account);
    } finally {
      transport.close();
    }
  },
};
