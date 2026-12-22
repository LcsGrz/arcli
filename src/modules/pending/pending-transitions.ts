import { defined } from '../../lib/objects/defined';

import { requestData } from './pending-request';
import type {
  NewPending,
  PendingEvent,
  PendingOutcome,
  PendingRef,
  PendingRequest,
  PendingState,
  StoredPending,
} from './pending-store';

/**
 * Las transiciones de la cola, en un solo lugar y puras: cada implementación de `PendingStore` lee el pendiente, pregunta
 * acá y guarda lo que diga, sin que otro escriba en el medio.
 *
 * La regla que evita facturar dos veces: una venta suelta su número solo si nunca se mandó o si ARCA mostró que ese
 * número lo ocupa otro comprobante. Mientras una solicitud vieja pueda llegar, se reintenta con el mismo número, y ARCA
 * autoriza una sola.
 */

const SENDING_EXPIRES_MS = 5 * 60 * 1000;
const EMPTY_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

type NextPending = StoredPending | undefined;
type Changes = { readonly [K in keyof StoredPending]?: StoredPending[K] | undefined };

const isClosed = ({ estado }: Pick<StoredPending, 'estado'>) => estado === 'emitido' || estado === 'descartado';

/** El estado como se lee: `enviando` hace más de 5 minutos es `sin-confirmar` (el proceso pudo haber muerto). */
function readState({ enviadoEl, estado }: StoredPending, now: Date): PendingState {
  const expired =
    estado === 'enviando' && enviadoEl !== undefined && now.getTime() - Date.parse(enviadoEl) > SENDING_EXPIRES_MS;

  return expired ? 'sin-confirmar' : estado;
}

/** El pendiente guardado, con el estado como se lee. */
export function asRead(pending: StoredPending, now: Date): StoredPending {
  return { ...pending, estado: readState(pending, now) };
}

/** Si se ve en la cola, ya leído con `asRead`. */
export const isInQueue = (pending: StoredPending) => !isClosed(pending) && pending.estado !== 'enviando';

/** Del más viejo al más nuevo; los de un lote, por su orden. */
export function oldestFirst(a: StoredPending, b: StoredPending): number {
  return (
    a.creadoEl.localeCompare(b.creadoEl) || (a.lote?.orden ?? 0) - (b.lote?.orden ?? 0) || a.id.localeCompare(b.id)
  );
}

/** Uno nuevo: con solicitud, ya `enviando` en el intento 1; de la cola, `sin-enviar` en el 0. */
export function newPending(pending: NewPending, id: string, now: Date): StoredPending {
  const at = now.toISOString();
  const base = { ...pending, creadoEl: at, enviadoAntes: false, id };

  return pending.origen === 'emision'
    ? { ...base, ...requestData(pending, pending.solicitud), enviadoEl: at, estado: 'enviando', intento: 1 }
    : { ...base, estado: 'sin-enviar', intento: 0 };
}

const change = (pending: StoredPending, changes: Changes): StoredPending =>
  defined({ ...pending, ...changes }) as StoredPending;

/** Lo que se suelta con el número: la solicitud lo lleva adentro. */
const WITHOUT_NUMBER = {
  huella: undefined,
  idSolicitud: undefined,
  numero: undefined,
  solicitud: undefined,
  verificadoEl: undefined,
} as const satisfies Changes;

/** La primera vez que se manda, en la misma emisión que lo creó: nadie lo vio en la cola. */
const isFirstEmission = ({ intento, origen }: StoredPending) => origen === 'emision' && intento === 1;

function afterCut(pending: StoredPending, keep: boolean, at: string): StoredPending {
  if (pending.enviadoAntes) {
    return change(pending, { estado: 'sin-confirmar' });
  }

  return isFirstEmission(pending) && !keep
    ? change(pending, { cerradoEl: at, enviadoEl: undefined, estado: 'descartado', motivo: 'cortado' })
    : change(pending, { ...WITHOUT_NUMBER, enviadoEl: undefined, estado: 'sin-enviar' });
}

/** A dónde lleva cada hecho; `undefined` si no vale desde su estado. */
function afterEvent(pending: StoredPending, event: PendingEvent, now: Date): NextPending {
  const at = now.toISOString();
  const state = readState(pending, now);
  // Quien lo mandó sigue siendo quien sabe qué pasó, aunque hayan pasado los 5 minutos.
  const sending = pending.estado === 'enviando';
  // Mirar el número: de uno sin confirmar o, tras un rechazo, de uno que no es la primera emisión.
  const checkable = state === 'sin-confirmar' || (sending && !isFirstEmission(pending));

  switch (event.hecho) {
    case 'emitido':
      return isClosed(pending)
        ? undefined
        : change(pending, {
            cae: event.cae,
            cerradoEl: at,
            error: undefined,
            estado: 'emitido',
            motivo: undefined,
            numero: event.numero,
          });
    case 'rechazado':
      if (!sending) {
        return undefined;
      }

      return change(pending, {
        error: event.error,
        motivo: 'rechazado',
        ...(isFirstEmission(pending) ? { cerradoEl: at, estado: 'descartado' } : { estado: 'a-revisar' }),
      });
    case 'cortado':
      return sending ? afterCut(pending, event.dejarPendiente, at) : undefined;
    case 'sin-respuesta':
      return sending ? change(pending, { error: event.error, estado: 'sin-confirmar' }) : undefined;
    case 'numero-libre':
      return state === 'sin-confirmar' ? change(pending, { estado: 'sin-confirmar', verificadoEl: at }) : undefined;
    case 'numero-de-otro':
      return checkable && pending.numero !== undefined
        ? change(pending, {
            ...WITHOUT_NUMBER,
            estado: 'sin-enviar',
            hallazgo: { ...event.hallazgo, numero: pending.numero },
          })
        : undefined;
    case 'dudoso':
      return checkable && pending.numero !== undefined
        ? change(pending, {
            estado: 'a-revisar',
            hallazgo: { ...event.hallazgo, numero: pending.numero },
            motivo: 'dudoso',
          })
        : undefined;
    case 'es-otra-venta':
      return state === 'a-revisar' && pending.motivo === 'dudoso'
        ? change(pending, { ...WITHOUT_NUMBER, estado: 'sin-enviar', motivo: undefined })
        : undefined;
    case 'descartado':
      return isClosed(pending) || state === 'enviando'
        ? undefined
        : change(pending, { cerradoEl: at, estado: 'descartado', motivo: 'persona' });
  }
}

/** Tomarlo para mandar `request`: sube el intento. `undefined` si no se puede. */
function afterTake(pending: StoredPending, request: PendingRequest, now: Date): NextPending {
  const state = readState(pending, now);
  const data = requestData(pending, request);
  const free = pending.verificadoEl !== undefined && data.numero === pending.numero;

  return state === 'sin-enviar' || (state === 'sin-confirmar' && free)
    ? change(pending, {
        ...WITHOUT_NUMBER,
        ...data,
        enviadoAntes: pending.enviadoEl !== undefined,
        enviadoEl: now.toISOString(),
        error: undefined,
        estado: 'enviando',
        intento: pending.intento + 1,
      })
    : undefined;
}

function decide(
  stored: StoredPending | undefined,
  now: Date,
  isCurrent: (stored: StoredPending) => boolean,
  next: (stored: StoredPending) => NextPending,
): PendingOutcome {
  if (stored === undefined) {
    return { kind: 'not-found' };
  }

  if (!isCurrent(stored)) {
    return { kind: 'taken-by-other', pending: asRead(stored, now) };
  }

  const pending = next(stored);

  return pending === undefined ? { kind: 'not-allowed', pending: asRead(stored, now) } : { kind: 'done', pending };
}

/** `PendingStore.record` sobre lo guardado: con `done`, `pending` es lo que hay que guardar. */
export function decideEvent(
  stored: StoredPending | undefined,
  ref: PendingRef,
  event: PendingEvent,
  now: Date,
): PendingOutcome {
  // Un CAE vale siempre: ARCA ya lo autorizó, lo haya mandado el intento que lo haya mandado.
  const isCurrent = ({ intento }: StoredPending) => event.hecho === 'emitido' || intento === ref.intento;

  return decide(stored, now, isCurrent, (pending) => afterEvent(pending, event, now));
}

/** `PendingStore.take` sobre lo guardado: con `done`, `pending` es lo que hay que guardar. */
export function decideTake(
  stored: StoredPending | undefined,
  ref: PendingRef,
  request: PendingRequest,
  now: Date,
): PendingOutcome {
  return decide(
    stored,
    now,
    ({ intento }) => intento === ref.intento,
    (pending) => afterTake(pending, request, now),
  );
}

/** Lo que se mira de cada uno para saber si se vacía. */
export type EmptyCandidate = Pick<
  StoredPending,
  'cerradoEl' | 'estado' | 'id' | 'numero' | 'puntoVenta' | 'tipo' | 'vaciadoEl'
>;

/** Los ids que toca vaciar (`PendingStore.emptyClosed`), entre todos los guardados. */
export function idsToEmpty(all: readonly EmptyCandidate[], now: Date): readonly string[] {
  const voucher = ({ numero, puntoVenta, tipo }: EmptyCandidate) => `${tipo}/${puntoVenta}/${numero}`;
  const open = new Set(all.filter((pending) => !isClosed(pending) && pending.numero !== undefined).map(voucher));

  return all
    .filter(
      (pending) =>
        pending.vaciadoEl === undefined &&
        pending.cerradoEl !== undefined &&
        now.getTime() - Date.parse(pending.cerradoEl) >= EMPTY_AFTER_MS &&
        !open.has(voucher(pending)),
    )
    .map(({ id }) => id);
}

/** Lo que queda de uno vaciado: qué comprobante era, cómo terminó y cuándo. */
export function emptied(pending: StoredPending, now: Date): StoredPending {
  const { cerradoEl, creadoEl, enviadoAntes, enviadoEl, estado, id, intento, motivo, numero } = pending;
  const { origen, puntoVenta, servicio, tipo, verificadoEl } = pending;

  return defined({
    cerradoEl,
    creadoEl,
    enviadoAntes,
    enviadoEl,
    estado,
    id,
    intento,
    motivo,
    numero,
    origen,
    puntoVenta,
    servicio,
    tipo,
    vaciadoEl: now.toISOString(),
    verificadoEl,
  });
}
