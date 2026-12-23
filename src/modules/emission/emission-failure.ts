/** Por qué no se sabe si se emitió, igual en todas las familias. */

/** No dice que ARCA contestó ni que se mando: pudo fallar antes, al armar la solicitud. */
const UNEXPECTED_EMISSION_ERROR = 'hubo un error inesperado al emitir';

/**
 * En la E, ARCA contesto con un comprobante que ya habia autorizado con ese `Id` de solicitud: no autorizo el que se
 * mando. Puede ser el mismo, de un envio anterior, o el de otro programa que uso ese `Id`: se sabe al consultar el numero.
 */
export class ReusedRequestIdError extends Error {
  override readonly name = 'ReusedRequestIdError';
}

/** Hasta donde se cita el mensaje original. */
const MAX_REASON_LENGTH = 200;

/** Una linea, sin pasarse del largo. */
export function shortenReason(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_REASON_LENGTH);
}

/** El texto de un dato de ARCA, sin recortar; un numero vale como texto y cualquier otra cosa, no. */
export function readResponseText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  return typeof value === 'string' && value.trim() ? value : null;
}

/**
 * Un error propio de JavaScript (`Cannot read properties of undefined`): el SDK o ARCLI leyeron algo que no estaba. Los
 * de red tambien pueden ser `TypeError` (`fetch failed`, con su `cause`, o los de Node, con `code`): esos quedan igual.
 */
function isInternalError(error: Error): boolean {
  const isBuiltIn =
    error instanceof TypeError ||
    error instanceof RangeError ||
    error instanceof ReferenceError ||
    error instanceof SyntaxError;

  return isBuiltIn && error.cause === undefined && !('code' in error);
}

function readReason(cause: unknown): string | null {
  if (typeof cause !== 'object' || cause === null) {
    return null;
  }

  // node-soap rechaza asi, sin `Error`, si lo que llega no es XML. Solo `faultstring`: `body` trae la respuesta cruda.
  const { Fault: fault, message } = cause as { readonly Fault?: { readonly faultstring?: unknown }; message?: unknown };

  return readResponseText(fault?.faultstring) ?? readResponseText(message);
}

/**
 * El motivo de una emision sin confirmar, para mostrar. La red, un timeout o un SOAP fault conservan su error; lo demas
 * va con un texto propio, el mensaje original para poder diagnosticarlo y el original en `cause`.
 */
export function describeEmissionFailure(cause: unknown): Error {
  if (cause instanceof Error && !isInternalError(cause)) {
    return cause;
  }

  if (typeof cause === 'string' && cause.trim()) {
    return new Error(cause, { cause });
  }

  const reason = shortenReason(readReason(cause) ?? '');

  return new Error(`${UNEXPECTED_EMISSION_ERROR}${reason ? ` (${reason})` : ''}`, { cause });
}
