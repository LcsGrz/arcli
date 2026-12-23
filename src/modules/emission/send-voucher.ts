import { EmissionUncertainError, type SentVoucher } from './emission.errors';

/** Se llama justo antes de la llamada que emite, sin nada asincronico en el medio. Si tira, no se envia. */
export type BeforeSending = (voucher: SentVoucher) => void;

/**
 * Con el numero ya pedido y antes de `BeforeSending`: guarda en esta computadora la solicitud que se esta por mandar. Si
 * tira, no se envia.
 */
export type SaveBeforeSending<Q> = (request: Q) => Promise<void>;

/**
 * Manda un comprobante a ARCA, una sola vez, con el numero ya resuelto: lo guarda en la cola, avisa, llama y lee.
 *
 * Hasta el aviso no se envio nada: un error sale tal cual. Desde la llamada no se sabe si se emitio, tampoco si lo que
 * falla es leer la respuesta: sale `EmissionUncertainError` (ERR-16).
 */
export async function sendVoucher<Q, A, R>(options: {
  readonly beforeSending?: BeforeSending;
  /**
   * Lee lo que contesto ARCA. Falla si no se puede saber si se emitio. Tiene que ser sincronica: no se espera adentro
   * del `try`, asi que una promesa que falla saldria con su error y no como `EmissionUncertainError`.
   */
  readonly read: (answer: A) => R;
  /** La solicitud, con su numero. */
  readonly request: Q;
  readonly saveBeforeSending?: SaveBeforeSending<Q>;
  /** La llamada que emite. */
  readonly send: (request: Q) => Promise<A>;
  readonly sent: SentVoucher;
}): Promise<R> {
  const { beforeSending, read, request, saveBeforeSending, send, sent } = options;

  await saveBeforeSending?.(request);

  // Fuera del try: si frena, no se envio. Sin `await` entre esto y la llamada que emite.
  beforeSending?.(sent);

  try {
    return read(await send(request));
  } catch (error) {
    throw new EmissionUncertainError({ ...sent, cause: error });
  }
}
