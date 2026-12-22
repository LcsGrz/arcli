import { setImmediate } from 'node:timers/promises';

import type { Clock } from '../../lib/time/clock';
import { failureOf, isLasting, type LocalSaveFailureReason, notifySaving } from '../vouchers/voucher-record-saving';

import type {
  NewPending,
  PendingEvent,
  PendingOutcome,
  PendingRef,
  PendingStore,
  StoredPending,
} from './pending-store';
import { MAX_SENDING_DELAY_MS } from './pending-times';

/*
 * Guardar en la cola lo que se está por mandar a ARCA y cerrarlo con lo que conteste. Nunca lanza ni cambia la emisión:
 * lo que no se pudo guardar vuelve como dato (`PendingSaveReport`) y se avisa.
 */

/** Una vuelta entera del event loop: el segundo turno corre siempre después de atender las señales. */
async function attendSignals(): Promise<void> {
  await setImmediate();
  await setImmediate();
}

type PendingError = NonNullable<StoredPending['error']>;

/** Lo que contestó ARCA, para cerrar el pendiente: el CAE con el número que informó, o por qué lo rechazó. */
export type PendingAnswer = { readonly cae: string; readonly numero: number } | { readonly rechazo: PendingError };

/** Lo que no se pudo hacer en la cola con un comprobante que se mandó. */
export interface PendingSaveReport {
  /** No se pudo guardar antes de mandarlo. */
  readonly before?: LocalSaveFailureReason;
  /** Tiene CAE y no se pudo cerrar; `other-cae`: ya estaba emitido con otro CAE. */
  readonly closing?: LocalSaveFailureReason | 'other-cae';
}

/** Un comprobante de la corrida, desde que tiene número. Sin `save`, lo demás no hace nada. */
export interface PendingSending {
  /** Lo guarda por mandar. Si no se puede, se manda igual. */
  readonly save: (build: () => NewPending) => Promise<void>;
  /** Si pasó demasiado desde que se guardó: no hay que mandarlo. */
  readonly isLate: () => boolean;
  /** No se llegó a mandar: no queda pendiente. */
  readonly cut: () => Promise<void>;
  /** Se mandó y no se sabe qué pasó. Si no se había podido guardar, se intenta otra vez. */
  readonly unanswered: (error: PendingError) => Promise<void>;
  /** ARCA contestó. Con CAE, va después de guardar el comprobante. */
  readonly answered: (read: () => PendingAnswer) => Promise<PendingSaveReport | undefined>;
}

export interface PendingRecorder {
  readonly track: () => PendingSending;
}

export interface PendingRecorderOptions {
  /** Si se resuelve, se deja de esperar el cierre de lo que ARCA ya contestó. */
  readonly abandoned?: Promise<unknown>;
  readonly clock: Clock;
  /** Empieza (`true`) y termina (`false`) el cierre de uno con CAE. */
  readonly onSaving?: (saving: boolean) => void;
}

/**
 * La cola en una corrida (un comprobante o un lote). Después de una falla que no se arregla en la misma corrida (la base
 * tomada, el disco lleno) no se vuelve a esperar por los que siguen, salvo por el que quede sin confirmar.
 */
export function createPendingRecorder(
  store: PendingStore,
  { abandoned, clock, onSaving }: PendingRecorderOptions,
): PendingRecorder {
  let lasting: LocalSaveFailureReason | undefined;
  const interrupted = abandoned?.then(() => 'interrupted' as const);

  /**
   * Antes de seguir atiende las señales: el último intento de la base bloquea el proceso, y un Ctrl+C de ese momento
   * tiene que frenar el envío. Solo si algo falló: con la fila recién guardada, una señal cortaría el proceso con un
   * `enviando` de algo que nunca se mandó.
   */
  async function failed(error: unknown): Promise<LocalSaveFailureReason> {
    const { reason } = failureOf(error);

    if (isLasting(reason)) {
      lasting = reason;
    }

    await attendSignals();

    return reason;
  }

  function track(): PendingSending {
    let build: (() => NewPending) | undefined;
    let ref: PendingRef | undefined;
    let before: LocalSaveFailureReason | undefined;
    let startedAt = 0;

    async function create(toPending: () => NewPending): Promise<void> {
      const { id, intento } = await store.create(toPending());

      ref = { id, intento };
    }

    /** Lo que pasó, si importa; un error se descarta: el pendiente queda abierto y después se consulta su número. */
    async function recordQuietly(event: PendingEvent): Promise<void> {
      try {
        if (ref) {
          await store.record(ref, event);
        }
      } catch (error) {
        await failed(error);
      }
    }

    /** `undefined` si quedó cerrado, o a revisar. */
    async function closeIssued(
      sent: PendingRef,
      cae: string,
      numero: number,
    ): Promise<PendingSaveReport['closing'] | undefined> {
      const { kind }: PendingOutcome = await store.record(sent, { cae, fuente: 'respuesta', hecho: 'emitido', numero });

      if (kind === 'cae-of-other-pending') {
        // Puede ser la misma venta cargada otra vez: decide la persona (ver PendingOutcome).
        await store.record(sent, {
          error: { texto: `ARCA contestó con el CAE ${cae}, que ya es de otro pendiente` },
          hecho: 'sin-respuesta',
        });
        await store.record(sent, { hallazgo: { cae }, hecho: 'dudoso' });
      }

      return kind === 'issued-with-other-cae' ? 'other-cae' : undefined;
    }

    async function close(sent: PendingRef, read: () => PendingAnswer): Promise<PendingSaveReport | undefined> {
      const answer = read();

      if ('rechazo' in answer) {
        await recordQuietly({ error: answer.rechazo, hecho: 'rechazado' });

        return undefined;
      }

      notifySaving(onSaving, true);

      try {
        const attempt = closeIssued(sent, answer.cae, answer.numero).catch(failed);
        const closing = await (interrupted ? Promise.race([attempt, interrupted]) : attempt);

        return closing && { closing };
      } finally {
        notifySaving(onSaving, false);
      }
    }

    return {
      async answered(read) {
        if (!ref) {
          return before && { before };
        }

        try {
          return await close(ref, read);
        } catch (error) {
          return { closing: await failed(error) };
        }
      },
      cut: () => recordQuietly({ dejarPendiente: false, hecho: 'cortado' }),
      isLate: () => ref !== undefined && clock.now().getTime() - startedAt > MAX_SENDING_DELAY_MS,
      async save(toPending) {
        build = toPending;

        if (lasting) {
          before = lasting;

          return;
        }

        // Antes de guardar y no después: lo que tarde el guardado también cuenta.
        startedAt = clock.now().getTime();

        try {
          await create(toPending);
        } catch (error) {
          before = await failed(error);
        }
      },
      async unanswered(error) {
        if (!ref && build) {
          try {
            await create(build);
          } catch {
            return;
          }
        }

        await recordQuietly({ error, hecho: 'sin-respuesta' });
      },
    };
  }

  return { track };
}

/** Lo que contestó ARCA en cualquiera de las dos familias. `sent` es el número con que se mandó. */
export function pendingAnswerOf(
  response: { readonly arcaNumber?: number; readonly cae: string | null; readonly rejection?: PendingError },
  sent: number,
): PendingAnswer {
  return response.cae === null
    ? { rechazo: response.rejection ?? { texto: '' } }
    : { cae: response.cae, numero: response.arcaNumber ?? sent };
}
