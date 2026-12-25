import { setImmediate } from 'node:timers/promises';

import { expected } from '../../lib/objects/expected';
import type { Clock } from '../../lib/time/clock';
import { MAX_SENDING_DELAY_MS } from '../../lib/time/times';
import { failureOf, isLasting, type LocalSaveFailureReason, notifySaving } from '../vouchers/voucher-record-saving';

import type {
  NewPending,
  PendingEvent,
  PendingFindingInput,
  PendingOutcome,
  PendingRef,
  PendingRequest,
  PendingStore,
  StoredPending,
} from './pending-store';

/*
 * Guardar en la cola lo que se está por mandar a ARCA y cerrarlo con lo que conteste. Nunca lanza ni cambia la emisión:
 * lo que no se pudo guardar vuelve como dato (`PendingSaveReport`) y se avisa. La excepción es uno que ya estaba en la
 * cola: si no se puede tomar, no se manda (`PendingNotTakenError`).
 */

/**
 * No se pudo tomar uno que ya estaba en la cola: no se mandó. A diferencia de la primera emisión no hay apuro, porque ya
 * está guardado, y mandarlo sin tomarlo podría duplicarlo con otro ARCLI.
 */
export class PendingNotTakenError extends Error {
  override readonly name = 'PendingNotTakenError';

  constructor(
    /** Lo que contestó la cola, o el error con que falló. */
    readonly failure: { readonly cause: unknown } | { readonly outcome: PendingOutcome['kind'] },
  ) {
    super('No se pudo tomar el comprobante pendiente.', 'cause' in failure ? { cause: failure.cause } : undefined);
  }
}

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
  /**
   * Tiene CAE y no se pudo cerrar; `other-cae`: ya estaba emitido con otro CAE. `other-sale`: confirmado al consultar su
   * número, y al cerrarlo ese CAE ya era de otro pendiente, u otro ARCLI estaba mandando con el mismo número.
   */
  readonly closing?: LocalSaveFailureReason | 'other-cae' | 'other-sale';
}

export type PendingLook = Extract<PendingEvent, { hecho: 'dudoso' | 'numero-de-otro' | 'numero-libre' }>;

/** Un comprobante de la corrida, desde que tiene número. Sin `save`, lo demás no hace nada. */
export interface PendingSending {
  /**
   * Lo guarda por mandar. Si no se puede, se manda igual. Uno que ya estaba en la cola lo toma, y si no se puede tira
   * `PendingNotTakenError`: no hay que mandarlo.
   */
  readonly save: (build: () => NewPending) => Promise<void>;
  /** Si pasó demasiado desde que se guardó: no hay que mandarlo. */
  readonly isLate: () => boolean;
  /** No se llegó a mandar: no queda pendiente, y uno que ya estaba en la cola vuelve a como estaba. */
  readonly cut: () => Promise<void>;
  /** Se mandó y no se sabe qué pasó. Si no se había podido guardar, se intenta otra vez. */
  readonly unanswered: (error: PendingError) => Promise<void>;
  /** El id de su fila, si se pudo guardar. */
  readonly id: () => string | undefined;
  /** Lo que se vio al consultar su número, si no es el nuestro. Si se resuelve `stop`, se deja de esperar la base. */
  readonly looked: (event: PendingLook, stop: Promise<unknown>) => Promise<void>;
  /**
   * Al consultar su número está el nuestro. No lo cierra: eso lo hace `answered`, con el comprobante ya guardado, para
   * que si el proceso muere antes siga en la cola. Vuelve solo lo que impide darlo por emitido (ver `PendingOutcome`);
   * una falla de la base, o dejar de esperarla (`stop`), no lo impide.
   */
  readonly confirmed: (
    issued: { readonly cae: string; readonly hallazgo: PendingFindingInput; readonly numero: number },
    stop: Promise<unknown>,
  ) => Promise<'cae-of-other-pending' | 'number-in-flight' | undefined>;
  /** ARCA contestó. Con CAE, va después de guardar el comprobante. */
  readonly answered: (read: () => PendingAnswer) => Promise<PendingSaveReport | undefined>;
}

export interface PendingRecorder {
  /** Con `existing`, uno que ya está en la cola: `save` lo toma para mandarlo. Para consultarlo no hace falta. */
  readonly track: (existing?: PendingRef) => PendingSending;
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

  function track(existing?: PendingRef): PendingSending {
    let build: (() => NewPending) | undefined;
    let ref = existing;
    /** Uno que ya estaba en la cola se cambia por un corte solo si lo tomó este envío: si no, pudo haber salido antes. */
    let isOurs = existing === undefined;
    let before: LocalSaveFailureReason | undefined;
    let startedAt = 0;
    /** Lo que se vio al consultar su número, si es el nuestro. */
    let seen: PendingFindingInput | undefined;

    async function create(toPending: () => NewPending): Promise<void> {
      const { id, intento } = await store.create(toPending());

      ref = { id, intento };
    }

    async function take(pending: PendingRef, solicitud: PendingRequest): Promise<void> {
      // Antes de tomarlo y no después, como al guardar.
      startedAt = clock.now().getTime();

      const outcome = await store.take(pending, solicitud).catch((cause: unknown) => {
        throw new PendingNotTakenError({ cause });
      });

      if (outcome.kind !== 'done') {
        throw new PendingNotTakenError({ outcome: outcome.kind });
      }

      ref = { id: pending.id, intento: outcome.pending.intento };
      isOurs = true;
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
      const fuente = seen ? 'consulta' : 'respuesta';
      const { kind }: PendingOutcome = await store.record(sent, { cae, fuente, hecho: 'emitido', numero });

      if (seen && kind === 'cae-of-other-pending') {
        await store.record(sent, { hallazgo: seen, hecho: 'dudoso' });
      } else if (kind === 'cae-of-other-pending') {
        // Puede ser la misma venta cargada otra vez: decide la persona (ver PendingOutcome).
        await store.record(sent, {
          error: { texto: `ARCA contestó con el CAE ${cae}, que ya es de otro pendiente` },
          hecho: 'sin-respuesta',
        });
        await store.record(sent, { hallazgo: { cae }, hecho: 'dudoso' });
      }

      // Lo que se vio antes de guardar el comprobante (`confirmed`) cambió mientras tanto. Por respuesta no se avisa: ARCA
      // le contestó a este.
      if (seen && (kind === 'cae-of-other-pending' || kind === 'number-in-flight')) {
        return 'other-sale';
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
      async confirmed({ cae, hallazgo, numero }, stop) {
        seen = hallazgo;

        if (!ref) {
          return undefined;
        }

        notifySaving(onSaving, true);

        try {
          const checking = store
            .check(ref, { cae, fuente: 'consulta', hecho: 'emitido', numero })
            .catch(async (error: unknown) => void (await failed(error)));
          const kind = await Promise.race([checking, stop.then(() => undefined)]);

          if (kind === 'cae-of-other-pending') {
            // Puede ser la misma venta cargada otra vez: decide la persona.
            await Promise.race([recordQuietly({ hallazgo, hecho: 'dudoso' }), stop]);
          }

          return kind === 'cae-of-other-pending' || kind === 'number-in-flight' ? kind : undefined;
        } finally {
          notifySaving(onSaving, false);
        }
      },
      async cut() {
        if (isOurs) {
          await recordQuietly({ dejarPendiente: false, hecho: 'cortado' });
        }
      },
      id: () => ref?.id,
      isLate: () => ref !== undefined && clock.now().getTime() - startedAt > MAX_SENDING_DELAY_MS,
      async looked(event, stop) {
        await Promise.race([recordQuietly(event), stop]);
      },
      async save(toPending) {
        if (existing) {
          const sent = toPending();

          if (sent.origen !== 'emision') {
            throw new Error('Se quiso mandar un pendiente sin su solicitud.');
          }

          return take(existing, sent.solicitud);
        }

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
  sent: number | undefined,
): PendingAnswer {
  return response.cae === null
    ? { rechazo: response.rejection ?? { texto: '' } }
    : // Con CAE lo llama `answered`, que atrapa el error: el comprobante sale igual y se avisa que no se pudo cerrar.
      { cae: response.cae, numero: expected(response.arcaNumber ?? sent, 'el número del comprobante') };
}
