import { defined } from '../../lib/objects/defined';
import { EMPTY_AFTER_MS, SENDING_EXPIRES_MS } from '../../lib/time/times';

import { isSameSale, requestData, saleKeyText, typeToSend } from './pending-request';
import type {
  NewPending,
  PendingEvent,
  PendingOutcome,
  PendingRef,
  PendingRequest,
  PendingState,
  SaleKey,
  SeenPending,
  StoredPending,
} from './pending-store';
import { cleanEvent, cleanNewPending } from './pending-texts';
import { isSameSeries } from './scheduled-series';

/**
 * Las transiciones de la cola, en un solo lugar y puras: cada implementación de `PendingStore` lee el pendiente, pregunta
 * acá y guarda lo que diga, sin que otro escriba en el medio.
 *
 * La regla que evita facturar dos veces: una venta suelta su número solo si nunca se mandó o si ARCA mostró que ese
 * número lo ocupa otro comprobante. Mientras una solicitud vieja pueda llegar, se reintenta con el mismo número, y ARCA
 * autoriza una sola.
 */

type NextPending = StoredPending | undefined;
type Issued = Extract<PendingEvent, { hecho: 'emitido' }>;
type Changes = { readonly [K in keyof StoredPending]?: StoredPending[K] | undefined };

/** Si ya no hay nada que hacer con él: está emitido o descartado. */
export const isClosed = ({ estado }: Pick<StoredPending, 'estado'>): boolean =>
  estado === 'emitido' || estado === 'descartado';

const sameVoucher = (a: StoredPending, b: StoredPending) =>
  a.tipo === b.tipo && a.puntoVenta === b.puntoVenta && a.numero === b.numero;

/** El estado como se lee: `enviando` hace más de `SENDING_EXPIRES_MS` es `sin-confirmar` (el proceso pudo haber muerto). */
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
export const isInQueue = ({ estado }: StoredPending) =>
  estado === 'a-revisar' || estado === 'sin-confirmar' || estado === 'sin-enviar';

/** Los programados sin cerrar (`PendingStore.listScheduled`), entre los guardados. */
export function scheduledOf(all: readonly StoredPending[], now: Date): readonly StoredPending[] {
  const day = ({ contexto }: StoredPending) => contexto?.programada?.para ?? '';

  return all
    .filter((pending) => !isClosed(pending) && pending.contexto?.programada !== undefined)
    .map((pending) => asRead(pending, now))
    .sort((a, b) => day(a).localeCompare(day(b)) || oldestFirst(a, b));
}

/** Del más viejo al más nuevo; los de un lote, por su orden. */
export function oldestFirst(a: StoredPending, b: StoredPending): number {
  return (
    a.creadoEl.localeCompare(b.creadoEl) || (a.lote?.orden ?? 0) - (b.lote?.orden ?? 0) || a.id.localeCompare(b.id)
  );
}

/** Uno nuevo: con solicitud, ya `enviando` en el intento 1; de la cola, `sin-enviar` (o `programado`) en el 0. */
export function newPending(input: NewPending, id: string, now: Date): StoredPending {
  const pending = cleanNewPending(input);
  const at = now.toISOString();
  const base = { ...pending, creadoEl: at, enviadoAntes: false, id };

  return pending.origen === 'emision'
    ? { ...base, ...requestData(pending, pending.solicitud), enviadoEl: at, estado: 'enviando', intento: 1 }
    : { ...base, estado: pending.contexto?.programada ? 'programado' : 'sin-enviar', intento: 0 };
}

const isSameScheduledSale = (a: Pick<StoredPending, 'contexto'>, b: Pick<StoredPending, 'contexto'>): boolean =>
  a.contexto?.programada?.venta === b.contexto?.programada?.venta;

/** El hallazgo nuevo, con las emitidas que la persona ya había dicho que son otra venta. */
const withAnswers = ({ hallazgo }: StoredPending, found: NonNullable<StoredPending['hallazgo']>) =>
  defined({ ...found, otras: hallazgo?.otras });

/** El hallazgo con la que se le mostró sumada a esas. */
const withOtherSale = ({ hallazgo }: StoredPending) =>
  hallazgo?.cae === undefined ? hallazgo : { ...hallazgo, otras: [...(hallazgo.otras ?? []), hallazgo.cae] };

const change = (pending: StoredPending, changes: Changes): StoredPending =>
  defined<StoredPending>({ ...pending, ...changes });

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

function afterCut(pending: StoredPending, at: string): StoredPending {
  if (pending.enviadoAntes) {
    return change(pending, { estado: 'sin-confirmar' });
  }

  return isFirstEmission(pending)
    ? change(pending, { cerradoEl: at, enviadoEl: undefined, estado: 'descartado', motivo: 'cortado' })
    : change(pending, { ...WITHOUT_NUMBER, enviadoEl: undefined, estado: 'sin-enviar' });
}

/**
 * Un CAE para `pending`. Dos pendientes nunca comparten uno: entre dos ventas iguales con el mismo número se lo queda el
 * primero que cierra, aunque la respuesta de ARCA haya sido para el otro, y ese lo revisa la persona: puede ser la misma
 * venta cargada dos veces. Por consulta, además, se espera a otro que esté mandando con el mismo número. Uno
 * `sin-confirmar` no frena: dos iguales quedarían trabados para siempre.
 */
function decideIssued(
  pending: StoredPending,
  { cae, fuente, numero }: Issued,
  others: readonly StoredPending[],
  now: Date,
): PendingOutcome {
  const unchanged = (kind: PendingOutcome['kind']) => ({ kind, pending: asRead(pending, now) }) as PendingOutcome;

  if (pending.estado === 'emitido') {
    return unchanged(pending.cae === cae ? 'done' : 'issued-with-other-cae');
  }

  if (pending.enviadoEl === undefined) {
    return unchanged('not-allowed');
  }

  if (fuente === 'consulta' && (isClosed(pending) || numero !== pending.numero)) {
    return unchanged('not-allowed');
  }

  const rivals = others.filter(({ id, servicio }) => id !== pending.id && servicio === pending.servicio);

  if (rivals.some((rival) => rival.cae === cae)) {
    return unchanged('cae-of-other-pending');
  }

  if (
    fuente === 'consulta' &&
    rivals.some((rival) => sameVoucher(rival, pending) && readState(rival, now) === 'enviando')
  ) {
    return unchanged('number-in-flight');
  }

  return {
    kind: 'done',
    pending: change(pending, {
      cae,
      cerradoEl: now.toISOString(),
      error: undefined,
      estado: 'emitido',
      motivo: undefined,
      numero,
    }),
  };
}

/** Si está como se le mostró a la persona. */
function isAsSeen(pending: StoredPending, seen: SeenPending, now: Date): boolean {
  const key = ({ estado, hallazgo, motivo }: SeenPending) =>
    JSON.stringify([estado, motivo ?? null, Object.entries(hallazgo ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))]);

  return key(asRead(pending, now)) === key(seen);
}

/** Si lo que se vio no alcanza para saber si está emitido: decide la persona. */
export const isDoubtful = ({ estado, motivo }: StoredPending): boolean => estado === 'a-revisar' && motivo === 'dudoso';

/** Si lo que lo hace dudoso no está en su número, sino en el de una venta igual que ya se emitió (`repetida`). */
export const isRepeated = (pending: StoredPending) =>
  isDoubtful(pending) && pending.hallazgo !== undefined && pending.hallazgo.numero !== pending.numero;

/** A dónde lleva cada hecho; `undefined` si no vale desde su estado. */
function afterEvent(pending: StoredPending, event: Exclude<PendingEvent, Issued>, now: Date): NextPending {
  const at = now.toISOString();
  const state = readState(pending, now);
  // Quien lo mandó sigue siendo quien sabe qué pasó, aunque se haya dado por cortado.
  const sending = pending.estado === 'enviando';
  const rejected = state === 'a-revisar' && pending.motivo === 'rechazado';
  // Lo que se vio en su número: de la primera emisión, recién cuando está sin confirmar (rechazada, se descarta); de uno
  // `dudoso`, decide la persona.
  const checkable = state === 'sin-confirmar' || rejected || (sending && !isFirstEmission(pending));

  switch (event.hecho) {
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
      return sending ? afterCut(pending, at) : undefined;
    case 'sin-respuesta':
      return sending ? change(pending, { error: event.error, estado: 'sin-confirmar' }) : undefined;
    case 'numero-libre':
      return state === 'sin-confirmar' || rejected ? change(pending, { estado: state, verificadoEl: at }) : undefined;
    case 'numero-de-otro':
      return checkable && pending.numero !== undefined
        ? change(pending, {
            ...WITHOUT_NUMBER,
            estado: 'sin-enviar',
            hallazgo: withAnswers(pending, { ...event.hallazgo, numero: pending.numero }),
            motivo: undefined,
          })
        : undefined;
    case 'dudoso':
      return checkable && pending.numero !== undefined
        ? change(pending, {
            estado: 'a-revisar',
            hallazgo: withAnswers(pending, { ...event.hallazgo, numero: pending.numero }),
            motivo: 'dudoso',
          })
        : undefined;
    case 'repetida':
      return state === 'sin-enviar' || ((state === 'sin-confirmar' || rejected) && pending.verificadoEl !== undefined)
        ? change(pending, { estado: 'a-revisar', hallazgo: withAnswers(pending, event.hallazgo), motivo: 'dudoso' })
        : undefined;
    case 'toca': {
      const { entrada = pending.entrada, fecha, totalCentavos = pending.totalCentavos } = event;

      return state === 'programado'
        ? change(pending, { entrada, estado: 'sin-enviar', fecha, totalCentavos })
        : undefined;
    }
    case 'no-salio':
      return state === 'programado' || (state === 'sin-enviar' && pending.contexto?.programada)
        ? change(pending, { error: event.error, estado: 'sin-enviar' })
        : undefined;
    case 'editado':
      return state === 'programado'
        ? {
            ...newPending(event.nuevo, pending.id, now),
            // Una igual emitida mientras esperaba puede ser esta (`sameSalesOf`): editarla no lo borra, salvo que sea otra venta.
            ...(isSameScheduledSale(pending, event.nuevo) ? { creadoEl: pending.creadoEl } : {}),
            intento: pending.intento + 1,
          }
        : undefined;
    case 'es-otra-venta':
      return state === 'a-revisar' && pending.motivo === 'dudoso'
        ? change(pending, {
            ...WITHOUT_NUMBER,
            estado: 'sin-enviar',
            hallazgo: withOtherSale(pending),
            motivo: undefined,
          })
        : undefined;
    case 'descartado':
      return state === 'programado' ||
        state === 'sin-enviar' ||
        state === 'a-revisar' ||
        (state === 'sin-confirmar' && pending.verificadoEl !== undefined)
        ? change(pending, { cerradoEl: at, estado: 'descartado', motivo: 'persona' })
        : undefined;
  }
}

/** Tomarlo para mandar `request`: sube el intento. `undefined` si no se puede. */
function afterTake(pending: StoredPending, request: PendingRequest, now: Date): NextPending {
  const state = readState(pending, now);
  const tipo = state === 'sin-enviar' ? typeToSend(pending, request) : pending.tipo;
  const data = requestData({ ...pending, tipo }, request);
  // Uno que pudo haber salido se reintenta igual: con otro receptor o total serían dos ventas.
  const retry =
    (state === 'sin-confirmar' || (state === 'a-revisar' && pending.motivo === 'rechazado')) &&
    pending.verificadoEl !== undefined &&
    pending.solicitud !== undefined &&
    isSameSale(pending.solicitud, request);

  return state === 'sin-enviar' || retry
    ? change(pending, {
        ...WITHOUT_NUMBER,
        ...data,
        enviadoAntes: pending.enviadoEl !== undefined,
        enviadoEl: now.toISOString(),
        error: undefined,
        estado: 'enviando',
        intento: pending.intento + 1,
        motivo: undefined,
        tipo,
      })
    : undefined;
}

const outcomeOf = (stored: StoredPending, next: NextPending, now: Date): PendingOutcome =>
  next === undefined ? { kind: 'not-allowed', pending: asRead(stored, now) } : { kind: 'done', pending: next };

/**
 * `PendingStore.record` sobre lo guardado: con `done`, `pending` es lo que hay que guardar. `others` son los pendientes
 * que pueden tener el mismo comprobante (los que tienen ese CAE o el mismo número); puede traer de más.
 */
export function decideEvent(
  stored: StoredPending | undefined,
  ref: PendingRef,
  rawEvent: PendingEvent,
  others: readonly StoredPending[],
  now: Date,
): PendingOutcome {
  const event = cleanEvent(rawEvent);

  if (stored === undefined) {
    return { kind: 'not-found' };
  }

  // Solo la respuesta de ARCA no depende del intento: lo que se vio al consultar puede ser viejo si otro ya lo tomó.
  const isAnswer = event.hecho === 'emitido' && event.fuente === 'respuesta';

  if (
    (!isAnswer && stored.intento !== ref.intento) ||
    (event.hecho === 'descartado' && event.visto && !isAsSeen(stored, event.visto, now))
  ) {
    return { kind: 'taken-by-other', pending: asRead(stored, now) };
  }

  return event.hecho === 'emitido'
    ? decideIssued(stored, event, others, now)
    : outcomeOf(stored, afterEvent(stored, event, now), now);
}

/** `PendingStore.take` sobre lo guardado: con `done`, `pending` es lo que hay que guardar. */
export function decideTake(
  stored: StoredPending | undefined,
  ref: PendingRef,
  request: PendingRequest,
  now: Date,
): PendingOutcome {
  if (stored === undefined) {
    return { kind: 'not-found' };
  }

  return stored.intento === ref.intento
    ? outcomeOf(stored, afterTake(stored, request, now), now)
    : { kind: 'taken-by-other', pending: asRead(stored, now) };
}

/** Lo que se mira de cada uno para saber si se vacía. */
export type EmptyCandidate = Pick<
  StoredPending,
  | 'cerradoEl'
  | 'contexto'
  | 'estado'
  | 'id'
  | 'moneda'
  | 'numero'
  | 'puntoVenta'
  | 'tipo'
  | 'totalCentavos'
  | 'vaciadoEl'
>;

/** La clave de su venta (`saleKeyText`), si se sabe: una nota E sin enviar pudo quedar sin su total. */
export function storedKeyOf({ moneda, puntoVenta, tipo, totalCentavos }: EmptyCandidate): readonly string[] {
  return moneda === undefined || totalCentavos === undefined
    ? []
    : [saleKeyText({ moneda, puntoVenta, tipo, totalCentavos })];
}

/** `PendingStore.findAlike`, entre los guardados. */
export function findAlike(
  all: readonly StoredPending[],
  keys: readonly SaleKey[],
  now: Date,
): readonly StoredPending[] {
  const wanted = new Set(keys.map(saleKeyText));

  return all
    .filter((pending) => pending.vaciadoEl === undefined && storedKeyOf(pending).some((key) => wanted.has(key)))
    .map((pending) => asRead(pending, now))
    .sort(oldestFirst);
}

/** Los ids que toca vaciar (`PendingStore.emptyClosed`), entre todos los guardados. */
export function idsToEmpty(all: readonly EmptyCandidate[], now: Date): readonly string[] {
  const voucher = ({ numero, puntoVenta, tipo }: EmptyCandidate) => `${tipo}/${puntoVenta}/${numero}`;
  const isOpen = (pending: EmptyCandidate) => !isClosed(pending);
  const open = new Set(all.filter((pending) => isOpen(pending) && pending.numero !== undefined).map(voucher));
  // Uno abierto puede ser la misma venta que un emitido: antes de reintentarlo se comparan sus solicitudes.
  const openSales = Map.groupBy(all.filter(isOpen), (pending) => storedKeyOf(pending).join());
  // El que sigue en su serie no es la misma venta: si contara, los de una serie viva no se vaciarían nunca.
  const mayBeOpen = (pending: EmptyCandidate) =>
    storedKeyOf(pending).some((key) => openSales.get(key)?.some((other) => !isSameSeries(other, pending)));
  // De una nota E sin enviar puede no saberse el total: puede ser cualquiera de su tipo y punto de venta.
  const series = ({ puntoVenta, tipo }: EmptyCandidate) => `${tipo}/${puntoVenta}`;
  const openUnknown = new Set(
    all.filter((pending) => isOpen(pending) && storedKeyOf(pending).length === 0).map(series),
  );

  return all
    .filter(
      (pending) =>
        pending.vaciadoEl === undefined &&
        pending.cerradoEl !== undefined &&
        now.getTime() - Date.parse(pending.cerradoEl) >= EMPTY_AFTER_MS &&
        !open.has(voucher(pending)) &&
        !(pending.estado === 'emitido' && (openUnknown.has(series(pending)) || mayBeOpen(pending))),
    )
    .map(({ id }) => id);
}

/**
 * Lo que queda de uno vaciado: qué comprobante era, cómo terminó y cuándo. Con el CAE, para que otro pendiente igual no
 * se quede con el mismo.
 */
export function emptied(pending: StoredPending, now: Date): StoredPending {
  const { cae, cerradoEl, creadoEl, enviadoAntes, enviadoEl, estado, id, intento, motivo, numero } = pending;
  const { origen, puntoVenta, servicio, tipo, verificadoEl } = pending;

  return defined({
    cae,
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
