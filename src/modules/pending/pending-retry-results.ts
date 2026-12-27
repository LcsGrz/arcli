import { InputValidationError } from '../../lib/errors/app-error';
import { EmissionUncertainError } from '../emission/emission.errors';
import { EmissionDelayedError, EmissionStoppedError } from '../emission/emission-interruption';
import { LocalDataError } from '../local-data/local-data-error';

import { PendingNotTakenError } from './pending-recorder';
import type { NotRetriedReason, RetryResult } from './pending-retry.types';
import type { RetriedOutcome } from './pending-retry-sales';
import type { StoredPending } from './pending-store';
import { isDoubtful } from './pending-transitions';

/*
 * Qué se dice de cada pendiente que se reintentó, según lo que contestó ARCA y cómo quedó en la cola.
 */

type NotEmitted = Extract<RetryResult, { readonly kind: 'sin-emitir' }>;

export const notEmitted = (
  reason: NotRetriedReason,
  pending: StoredPending,
  extra: Pick<NotEmitted, 'accepted' | 'cause' | 'failure' | 'waitsFor'> = {},
): RetryResult => ({ ...extra, kind: 'sin-emitir', pending, reason });

/** Si su número puede terminar autorizado y no se sabe: se mandó, o no se pudo consultar. */
export const isInDoubt = (result: RetryResult) =>
  result.kind === 'sin-emitir' &&
  (result.reason === 'sin-confirmar' || (result.reason === 'arca-no-contesta' && result.pending.numero !== undefined));

/** El resultado de uno que ya no hay que mandar, según cómo está en la cola. */
export function settled(pending: StoredPending): RetryResult | undefined {
  switch (pending.estado) {
    case 'a-revisar':
      return isDoubtful(pending) ? notEmitted('dudoso', pending) : undefined;
    case 'descartado':
      return notEmitted('ya-descartado', pending);
    case 'emitido':
      return { cae: pending.cae, kind: 'ya-emitido', pending };
    case 'enviando':
      return notEmitted('otro-arcli-lo-emite', pending);
    case 'programado':
      return notEmitted('programado', pending);
    case 'sin-confirmar':
    case 'sin-enviar':
      return undefined;
  }
}

/** Una falla antes de mandarlo. */
export function failedBefore(error: unknown, pending: StoredPending): RetryResult {
  if (error instanceof LocalDataError) {
    return notEmitted('base-no-disponible', pending, { cause: error, failure: error.reason });
  }

  return notEmitted(error instanceof InputValidationError ? 'entrada-invalida' : 'arca-no-contesta', pending, {
    cause: error,
  });
}

/**
 * Lo que pasó al mandarlo; `lost`, si su número es de otro y necesita uno nuevo. `now` es como quedó, y sin poder
 * leerlo se dice que no se sabe: nunca se manda de nuevo por lo que se leyó antes de mandar.
 */
export function readSending(
  outcome: RetriedOutcome,
  sent: StoredPending,
  now: StoredPending | undefined,
  wasAlreadyIssued: boolean,
): RetryResult | { readonly lost: StoredPending } {
  const pending = now ?? sent;

  if ('error' in outcome) {
    const { error } = outcome;

    if (error instanceof PendingNotTakenError) {
      return notTaken(error, pending);
    }

    if (error instanceof EmissionStoppedError || error instanceof EmissionDelayedError) {
      return notEmitted('cancelado', pending, { cause: error });
    }

    return error instanceof EmissionUncertainError ? afterSending(sent, now, error) : failedBefore(error, pending);
  }

  const { voucher } = outcome;
  const { pendingRecord, response } = voucher.result;

  if (response.cae === null) {
    return afterSending(sent, now);
  }

  // El CAE es de otro pendiente: puede ser la misma venta cargada dos veces, y la decide la persona.
  if (isDoubtful(pending)) {
    return notEmitted('dudoso', pending);
  }

  if (pendingRecord?.closing === 'other-sale') {
    return notEmitted('sin-confirmar', pending);
  }

  return { cae: response.cae, kind: wasAlreadyIssued ? 'ya-emitido' : 'emitido', pending, voucher };
}

function notTaken({ failure }: PendingNotTakenError, pending: StoredPending): RetryResult {
  if ('cause' in failure) {
    const { cause } = failure;

    return notEmitted('base-no-disponible', pending, {
      cause,
      failure: cause instanceof LocalDataError ? cause.reason : undefined,
    });
  }

  return (
    settled(pending) ??
    notEmitted(failure.outcome === 'not-allowed' ? 'distinto-del-enviado' : 'otro-arcli-lo-emite', pending)
  );
}

/** Se mandó y no hay un CAE: manda cómo quedó en la cola después de consultar su número. */
function afterSending(
  sent: StoredPending,
  now: StoredPending | undefined,
  cause?: unknown,
): RetryResult | { readonly lost: StoredPending } {
  if (now?.estado === 'sin-enviar') {
    return { lost: now };
  }

  const done = now && now.estado !== 'enviando' ? settled(now) : undefined;
  const reason = now?.estado === 'a-revisar' ? 'rechazado' : 'sin-confirmar';

  return done ?? notEmitted(reason, now ?? sent, { cause });
}
