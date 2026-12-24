import { AppError } from '../../lib/errors/app-error';
import type { ErrorCode } from '../../lib/errors/error-codes';

import type { EmailAccount } from './email.types';
import { isGmailServer, isMicrosoftServer, MICROSOFT_SERVER_NOTICE } from './email-provider';

type EmailErrorCode = Extract<ErrorCode, `EMAIL_${string}`>;

export class EmailError extends AppError {
  /** Sin esto, no llegó a hablar con el servidor. */
  public readonly failure?: EmailFailure;

  public constructor(
    code: EmailErrorCode,
    message: string,
    {
      failure,
      ...options
    }: { readonly details?: Record<string, unknown>; readonly failure?: EmailFailure; readonly suggestion: string },
  ) {
    super(message, { code, ...options });
    this.name = 'EmailError';
    this.failure = failure;
  }
}

/** Por qué no salió, sin el error de la librería: trae lo que contestó el servidor y no se controla qué dice. */
export type EmailFailure =
  | 'certificado'
  | 'contrasena'
  | 'cortado'
  | 'desconocido'
  | 'dudoso'
  | 'rechazado'
  | 'sin-cifrado'
  | 'sin-conexion'
  | 'sin-ingreso'
  | 'sin-respuesta'
  | 'servidor-inexistente'
  | 'temporal';

/** Si es de la cuenta o del servidor, y no de ese email: al siguiente le pasaría lo mismo. */
export function failsForEveryEmail(failure: EmailFailure): boolean {
  switch (failure) {
    case 'certificado':
    case 'contrasena':
    case 'servidor-inexistente':
    case 'sin-cifrado':
    case 'sin-conexion':
    case 'sin-ingreso':
    case 'sin-respuesta':
      return true;
    case 'cortado':
    case 'desconocido':
    case 'dudoso':
    case 'rechazado':
    case 'temporal':
      return false;
  }
}

const RETRY_PASSWORD = 'Volvé a escribirla con `arcli email configurar`.';

function authSuggestion(server: string): string {
  if (isGmailServer(server)) {
    return `Fijate que sea la contraseña de aplicación (16 letras) y no la de tu cuenta. Si cambiaste la de tu cuenta, Google anula las de aplicación: hay que crear otra. ${RETRY_PASSWORD}`;
  }

  return isMicrosoftServer(server)
    ? `${MICROSOFT_SERVER_NOTICE} Probá con un email de otro proveedor.`
    : `Revisá el usuario y la contraseña; algunos proveedores piden una contraseña aparte para otros programas. ${RETRY_PASSWORD}`;
}

const CHECK_SERVER = 'Revisá el servidor y el puerto con `arcli email estado`, y tu conexión a internet.';

/** Lo que pasó y qué hacer. */
export function emailFailure(failure: EmailFailure, { port, server, user }: EmailAccount): EmailError {
  const place = `${server} (puerto ${port})`;
  const connection = (message: string, suggestion = CHECK_SERVER) =>
    new EmailError('EMAIL_CONNECTION_ERROR', message, { failure, suggestion });

  switch (failure) {
    case 'contrasena':
      return new EmailError(
        'EMAIL_AUTH_ERROR',
        `${server} contestó, pero no aceptó el usuario ${user} o su contraseña.`,
        {
          failure,
          suggestion: authSuggestion(server),
        },
      );
    case 'certificado':
      return connection(
        `El certificado de ${place} no es válido, así que no se le mandó la contraseña.`,
        'Revisá que el servidor esté bien escrito con `arcli email estado`. Si está bien, avisale a tu proveedor de email.',
      );
    case 'sin-cifrado':
      return connection(
        `No se pudo cifrar la conexión con ${place}, así que no se le mandó la contraseña.`,
        'Casi siempre es el puerto: probá con 587 o con 465, con `arcli config establecer email.puerto <puerto>`.',
      );
    case 'servidor-inexistente':
      return connection(`No se encontró el servidor ${server}.`);
    case 'sin-conexion':
      return connection(`No se pudo conectar con ${place}.`);
    case 'sin-respuesta':
      return connection(`${place} no contestó a tiempo.`);
    case 'cortado':
      return connection(
        `${place} cortó la conexión antes de recibir el email: no salió.`,
        `Probá de nuevo en unos minutos. ${CHECK_SERVER}`,
      );
    case 'dudoso':
      return new EmailError('EMAIL_UNCERTAIN', `${server} recibió el email, pero no confirmó si lo mandó.`, {
        failure,
        suggestion: 'Puede que haya salido igual: fijate si llegó antes de mandarlo de nuevo.',
      });
    case 'temporal':
      return new EmailError('EMAIL_SEND_ERROR', `${server} no puede mandar el email en este momento: no salió.`, {
        failure,
        suggestion: 'Es algo pasajero del servidor, no hace falta cambiar nada. Esperá unos minutos y probá de nuevo.',
      });
    case 'sin-ingreso':
      return connection(
        `${place} no deja entrar con usuario y contraseña, así que no se mandó nada.`,
        'Casi siempre es el servidor o el puerto: pedile a tu proveedor los datos para mandar emails (SMTP) desde otros programas.',
      );
    case 'rechazado':
      return new EmailError('EMAIL_SEND_ERROR', `${server} aceptó la contraseña, pero no el email.`, {
        failure,
        suggestion:
          'Revisá el remitente y el destinatario: muchos servidores solo dejan mandar desde la misma dirección del usuario. También puede ser el tope de envíos del día.',
      });
    case 'desconocido':
      return new EmailError('EMAIL_SEND_ERROR', `No se pudo mandar el email con ${place}.`, {
        failure,
        suggestion: CHECK_SERVER,
      });
  }
}
