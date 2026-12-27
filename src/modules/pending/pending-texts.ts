import { defined } from '../../lib/objects/defined';

import type { NewPending, PendingEvent, StoredPending } from './pending-store';

/**
 * Los textos vacíos de lo que se guarda: un dato opcional vacío o con solo espacios es "no está", y no puede impedir que
 * el pendiente se guarde. No toca `entrada`, que queda como se cargó.
 */

type PendingError = NonNullable<StoredPending['error']>;

/** Un `AggregateError` de Node (ninguna dirección contestó) trae el mensaje vacío. */
const NO_DETAIL = 'Error sin detalle';

const isBlank = (value: unknown) => typeof value === 'string' && value.trim() === '';

const withoutBlanks = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => !isBlank(entry))) as T;

const cleanError = (error: PendingError): PendingError => ({
  ...withoutBlanks(error),
  texto: isBlank(error.texto) ? NO_DETAIL : error.texto,
});

export function cleanNewPending<T extends NewPending>(pending: T): T {
  return defined({
    ...withoutBlanks(pending),
    contexto: pending.contexto && withoutBlanks(pending.contexto),
    error: pending.error && cleanError(pending.error),
  });
}

export function cleanEvent(event: PendingEvent): PendingEvent {
  if ('error' in event) {
    return { ...event, error: cleanError(event.error) };
  }

  if ('hallazgo' in event) {
    const { diferencias } = event.hallazgo;

    return {
      ...event,
      hallazgo: defined({
        ...withoutBlanks(event.hallazgo),
        diferencias: diferencias?.filter((difference) => !isBlank(difference)),
      }),
    } as PendingEvent;
  }

  return 'nuevo' in event ? { ...event, nuevo: cleanNewPending(event.nuevo) } : event;
}

/** Por qué no salió uno programado que se cortó. */
export const CUT_BEFORE_SENDING = 'se cortó antes de mandarlo';
