import type { RepeatedSale } from '../pending/repeated-sale';
import type { UnsentVoucher } from '../pending/unsent';

/**
 * Lo que dejo una emision. El error es un dato y no una excepcion, para que nunca se pierda lo que ya se proceso: quien
 * llama lo entrega antes de informar el error. Que este la clave `error` es lo que dice que se corto.
 */
export type EmissionOutcome<R> =
  | { readonly results: R[] }
  | {
      readonly error: unknown;
      readonly results: R[];
      /**
       * No se mandó ninguno porque estas ventas ya están emitidas (`error` lo dice). Si la persona contesta que son otras, se
       * emite de nuevo con sus pendientes en `seen`.
       */
      readonly repeated?: readonly RepeatedSale[];
      /** Los que se pueden dejar pendientes: ARCA no contesta y su llamada que emite no empezo. */
      readonly unsent?: readonly UnsentVoucher[];
    };

/**
 * El aviso de cada respuesta de ARCA, con su posicion en la lista que se emite (desde 0). Se espera antes de seguir con
 * el proximo. Si falla, al llamarlo o despues, se ignora: el comprobante ya esta emitido y su resultado llega igual en
 * `results`, asi que no corta el lote ni puede verse como no emitido. Quien necesite saber que fallo lo anota adentro.
 */
export type OnEmitted<R> = (result: R, position: number) => Promise<void> | void;

export async function notifyEmitted<R>(onEmitted: OnEmitted<R> | undefined, result: R, position: number): Promise<R> {
  try {
    await onEmitted?.(result, position);
  } catch {
    // Ver OnEmitted.
  }

  return result;
}
