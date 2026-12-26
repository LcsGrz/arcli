import { type DebugFields, debugLog, elapsedMs } from '../../lib/debug/debug-log';
import { EMAIL_CONNECT_TIMEOUT_MS, EMAIL_SOCKET_TIMEOUT_MS } from '../../lib/time/times';
import { type EmailFailure, emailFailure } from '../../modules/email/email.errors';
import type { EmailSender } from '../../modules/email/email.types';
import { usesDirectTls } from '../../modules/email/email-account';

/** Lo que trae un error de nodemailer: https://nodemailer.com/errors */
interface SmtpError {
  readonly code?: string;
  /** El del sistema o de OpenSSL que nodemailer tapó con el suyo. */
  readonly originalCode?: string;
  /** El número con que contestó el servidor. */
  readonly responseCode?: number;
  /** De Node: `connect` si no llegó a conectarse. */
  readonly syscall?: string;
}

/** Los de Node al verificar un certificado: vencido, de otro nombre o firmado por alguien que no se conoce. */
const CERTIFICATE_ERROR = /CERT|ISSUER|LEAF_SIGNATURE/;

/** El servidor no conoce AUTH o esa forma de entrar (RFC 5321, 4.2.2, y RFC 4954, 6): no dice nada de la contraseña. */
const AUTH_NOT_SUPPORTED: ReadonlySet<number | undefined> = new Set([500, 502, 503, 504]);

/** Un 4xx es pasajero, también al entrar (RFC 5321, 4.2.1). */
const isTemporary = (responseCode = 0): boolean => responseCode >= 400 && responseCode < 500;

function classifyFailure(
  { code = '', originalCode = '', responseCode, syscall }: SmtpError,
  handedOver: boolean,
): EmailFailure {
  // Con el email entero entregado, solo la respuesta a ese email (`EMESSAGE`) dice que no salió.
  if (handedOver && code !== 'EMESSAGE') {
    return 'dudoso';
  }

  if (isTemporary(responseCode)) {
    return 'temporal';
  }

  if (CERTIFICATE_ERROR.test(originalCode)) {
    return 'certificado';
  }

  if (code === 'ETLS' || originalCode.startsWith('ERR_SSL')) {
    return 'sin-cifrado';
  }

  switch (code) {
    case 'EAUTH':
      return AUTH_NOT_SUPPORTED.has(responseCode) ? 'sin-ingreso' : 'contrasena';
    case 'EDNS':
      return 'servidor-inexistente';
    case 'ESOCKET':
      return syscall === 'connect' ? 'sin-conexion' : 'cortado';
    case 'ETIMEDOUT':
      return 'sin-respuesta';
    case 'ECONNECTION':
      return 'cortado';
    case 'EENVELOPE':
    case 'EMESSAGE':
      return 'rechazado';
    default:
      return 'desconocido';
  }
}

const mailbox = (address: string) => ({ address, name: '' });

/** Manda por SMTP con nodemailer, que se carga con el primer email. Sin cifrado o con un certificado malo, no manda. */
export const smtpSender: EmailSender = {
  send: async (account, { attachment, bcc, html, subject, text, to }, signal) => {
    const { createTransport } = await import('nodemailer');
    const transport = createTransport({
      auth: { pass: account.password, user: account.user },
      connectionTimeout: EMAIL_CONNECT_TIMEOUT_MS,
      // Sin esto, a un servidor que no pide contraseña le manda igual, sin entrar.
      forceAuth: true,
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

    const start = performance.now();
    // El servidor no: puede ser el dominio propio.
    const debugSent = (fields: DebugFields) =>
      debugLog('email', { puerto: account.port, ms: elapsedMs(start), ...fields });
    let handedOver = false;

    // Se lee hasta el final recién cuando el servidor pidió el email, y ahí se cierra: desde entonces puede salir.
    transport.use('stream', ({ message }, done) => {
      message.processFunc((content) => content.once('end', () => (handedOver = true)));
      done();
    });

    try {
      // Como objeto: una dirección con coma no se parte en dos.
      const { rejected } = await transport.sendMail({
        attachments: attachment && [
          { content: Buffer.from(attachment.content), contentType: 'application/pdf', filename: attachment.name },
        ],
        // Va solo como destinatario del envío (RCPT TO): nodemailer no la escribe en el mensaje.
        bcc: bcc === undefined ? undefined : mailbox(bcc),
        from: mailbox(account.sender),
        html,
        signal,
        subject,
        text,
        to: to.map(mailbox),
      });

      debugSent({ resultado: 'ok' });

      return { rejected };
    } catch (error) {
      // Cortado después de entregarlo puede haber salido: eso gana sobre el corte.
      if (!handedOver) {
        signal?.throwIfAborted();
      }

      const smtpError = error as SmtpError;
      const failure = classifyFailure(smtpError, handedOver);

      debugSent({
        resultado: 'error',
        motivo: failure,
        codigoExterno: smtpError.code,
        smtp: smtpError.responseCode,
      });
      throw emailFailure(failure, account);
    } finally {
      transport.close();
    }
  },
};
