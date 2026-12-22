import { AppError } from '../../lib/errors/app-error';
import { maxSendingDelayText } from '../pending/pending-times';
import type { RunCancellable } from '../pending/pending-verification';

import type { SentVoucher } from './billing.errors';

/**
 * Como se corta una emision desde afuera (ARQ-11). Nada de esto llega a la llamada que emite: no se cancela, a lo sumo
 * se deja de esperar su respuesta.
 */
export interface EmissionInterruption {
  /** Si se resuelve se deja de esperar a ARCA: lo que se envio queda sin confirmar y no se envia nada mas. */
  readonly abandoned?: Promise<unknown>;
  /**
   * Con que cortar las consultas que verifican una emision sin respuesta clara. Nunca envuelve la llamada que emite. Sin
   * esto se las deja de esperar igual, pero siguen hasta su propio plazo.
   */
  readonly cancellable?: RunCancellable;
  /**
   * Empieza (`true`) o termina (`false`) el guardado en esta computadora de lo que ARCA ya autorizó (LIBRO-1): para que
   * un aviso de Ctrl+C diga que ARCA ya contestó. No puede fallar: un error se ignora.
   */
  readonly onSaving?: (saving: boolean) => void;
  /** Justo antes de la llamada que emite. Si falla, no se envia. */
  readonly onSending?: (voucher: SentVoucher) => void;
  /** Se mira antes de cada comprobante y otra vez justo antes de enviarlo. */
  readonly shouldStop?: () => boolean;
  /** La primera linea del error de un lote cortado. Sin ella, "Se cortó el lote.". */
  readonly stopMessage?: () => string;
}

/** Se llama justo antes de la llamada que emite, sin nada asincronico en el medio. Si tira, no se envia. */
export type BeforeSending = (voucher: SentVoucher) => void;

/**
 * Con el numero ya pedido y antes de `BeforeSending`: guarda en esta computadora la solicitud que se esta por mandar. Si
 * tira, no se envia.
 */
export type SaveBeforeSending<Q> = (request: Q) => Promise<void>;

/** El motivo de lo que se envio y no se espero. */
export const ABANDONED_REASON = 'se cortó antes de que ARCA contestara';

/** Se corto antes de enviar ese comprobante. */
export class EmissionStoppedError extends AppError {
  public constructor() {
    super('Se cortó antes de enviarlo a ARCA.', { code: 'CANCELLED' });
    this.name = 'EmissionStoppedError';
  }
}

/**
 * Paso demasiado entre guardar el comprobante y enviarlo (la computadora se suspendio): no se envio. Con el codigo de
 * algo cortado antes de enviarse, pero no lo corto nadie: por eso no es un `EmissionStoppedError`.
 */
export class EmissionDelayedError extends AppError {
  public constructor() {
    super(
      `No se envió nada de este comprobante a ARCA: pasó más de ${maxSendingDelayText()} desde que se guardó en esta computadora.`,
      {
        code: 'CANCELLED',
        suggestion: 'Podés repetir la emisión. Suele pasar si la computadora se suspende justo antes de enviarlo.',
      },
    );
    this.name = 'EmissionDelayedError';
  }
}
