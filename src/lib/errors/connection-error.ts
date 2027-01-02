import { ArcaDeadlineError } from './deadline-error';

/** Como empiezan los errores de conexion de Node y de axios, sin los de archivo (`ETIMEDOUT: …, read '/ruta'`). */
const CONNECTION_ERROR =
  /^(?:(?:connect|read|write|getaddrinfo) (?:EAI_AGAIN|ECONNABORTED|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EPIPE|ETIMEDOUT)\b|socket hang up$|timeout of \d+ms exceeded$|fetch failed$)/;

/** Un error claro de conexion con ARCA o con el login en WSAA, o un pedido que vencio. */
export function isUnreachableError(error: unknown): boolean {
  return error instanceof ArcaDeadlineError || (error instanceof Error && CONNECTION_ERROR.test(error.message));
}

/** Como `isUnreachableError`, pero el login en WSAA no cuenta. */
export function isConnectionError(error: unknown): boolean {
  if (error instanceof ArcaDeadlineError) {
    return error.service !== 'WSAA';
  }

  if (!(error instanceof Error) || !isUnreachableError(error)) {
    return false;
  }

  const { config, hostname } = error as { config?: { url?: string }; hostname?: string } & Error;

  return ![error.message, config?.url, hostname].some((text) => text?.toLowerCase().includes('wsaa'));
}

/** Una respuesta SOAP, aunque sea un rechazo (`Fault`, que llega con un HTTP 500): ARCA contesto. */
const SOAP_ENVELOPE = /<(?:[\w-]+:)?Envelope[\s>]/;

/** Contesto el servidor pero no ARCA: un 5xx, o una pagina web con un 200. node-soap deja la respuesta en el error. */
function isAnswerWithoutSoap({ body, response }: { body?: unknown; response?: { status?: number } }): boolean {
  const status = response?.status;

  return (
    status !== undefined &&
    (status >= 500 || (status >= 200 && status < 300)) &&
    !(typeof body === 'string' && SOAP_ENVELOPE.test(body))
  );
}

/**
 * ARCA (o el login en WSAA) no contesta: por la red, por el plazo o porque en su lugar contesto otra cosa que no es SOAP.
 * Tambien si es la causa del error (`cause`). Dice por que fallo, no si algo se mando: eso lo sabe `emitBatch`. Es mas
 * amplia que `isUnreachableError`, de la que dependen los avisos y las tablas de la E: usarla solo para dejar pendiente o
 * para decir que ARCA no contesta.
 */
export function isArcaDown(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  // Si ninguna direccion contesta, el error de Node trae el codigo y el mensaje vacio.
  const { cause, code } = error as { cause?: unknown; code?: unknown };

  return (
    isUnreachableError(error) ||
    CONNECTION_ERROR.test(`connect ${String(code)}`) ||
    isAnswerWithoutSoap(error) ||
    isArcaDown(cause)
  );
}
