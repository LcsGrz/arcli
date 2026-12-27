import type { Clock } from '../../lib/time/clock';
import { LocalDataError, type LocalDataErrorReason } from '../local-data/local-data-error';
import type { LocalRecorder, LocalSaveReport } from '../vouchers/voucher-record-saving';

import { type Look, lookUp, type LookUpOptions, type NumberSeen, saveIssued } from './pending-lookup';
import { createPendingRecorder, type PendingSaveReport, type PendingSending } from './pending-recorder';
import type { PendingOutcome, PendingStore, StoredPending } from './pending-store';
import { sendingTimeLeft } from './pending-times';
import { isClosed, isDoubtful } from './pending-transitions';
import { followingOf } from './scheduled-series';

/*
 * `arcli pendientes descartar`: sacar de la cola uno que ya se resolvió. Antes consulta su número en ARCA: si está
 * emitido lo guarda, y ante la duda no lo descarta. Nunca manda nada.
 */

/** Por qué no se descartó. Son el `motivo` del `--json`: contrato. */
type NotDiscardedReason =
  | 'ambiguo'
  | 'arca-no-contesta'
  | 'base-no-disponible'
  | 'cancelado'
  | 'dudoso'
  | 'en-viaje'
  | 'no-existe'
  | 'otro-arcli-lo-cambio'
  | 'programado'
  | 'ya-descartado';

export type DiscardResult =
  | {
      /** Se repite todos los meses: el que sigue programado. */
      readonly following?: StoredPending;
      readonly kind: 'descartado';
      /** Lo que había en su número, si se consultó. */
      readonly seen?: NumberSeen;
    }
  | {
      /** Falta solo si no se guardó. */
      readonly cae?: string;
      /** Lo cerró otro ARCLI mientras tanto. */
      readonly byOther?: boolean;
      readonly kind: 'ya-emitido';
      /** Si se confirmó recién: lo que pasó al guardarlo. */
      readonly recovered?: {
        readonly pending?: PendingSaveReport;
        readonly report?: LocalSaveReport;
        /** Ver `VoucherMatch`: puede ser una venta igual de otro programa. */
        readonly unidentifiedReceiver: boolean;
      };
    }
  | {
      /** `arca-no-contesta`: lo que falló. */
      readonly cause?: unknown;
      /** `base-no-disponible`. */
      readonly failure?: LocalDataErrorReason;
      readonly kind: 'sin-descartar';
      /** `en-viaje`: cuánto falta, en ms. Sin esto, otro pendiente se está mandando con el mismo número. */
      readonly left?: number;
      readonly reason: NotDiscardedReason;
      readonly seen?: NumberSeen;
      /** `cancelado` con Ctrl+C: no hay que seguir preguntando. */
      readonly stopped?: boolean;
    };

/** Uno de los que se pidieron: el pendiente, o por qué no se sabe cuál es. */
export type RequestedPending =
  | { readonly pending: StoredPending; readonly reason?: undefined }
  | { readonly reason: 'ambiguo' | 'no-existe'; readonly typed: string };

/** Los pendientes de esos ids, enteros o abreviados, en el orden en que se pidieron. `repeated`: lo escrito de más. */
export async function findRequestedPendings(
  store: Pick<PendingStore, 'findByStart'>,
  ids: readonly string[],
): Promise<{ readonly repeated: readonly string[]; readonly requested: readonly RequestedPending[] }> {
  const requested = new Map<string, RequestedPending>();
  const repeated: string[] = [];

  for (const typed of ids) {
    const start = typed.trim().toLowerCase();
    // Se busca siempre, así una base que no se puede leer no pasa por "no existe". Uno vacío no es el principio de ninguno.
    const matches = await store.findByStart(start);
    const [pending, another] = start === '' ? [] : matches;
    const found: RequestedPending =
      pending && !another ? { pending } : { reason: another ? 'ambiguo' : 'no-existe', typed };
    const key = 'pending' in found ? found.pending.id : typed;

    if (requested.has(key)) {
      repeated.push(typed);
    } else {
      requested.set(key, found);
    }
  }

  return { repeated, requested: [...requested.values()] };
}

/** Si antes de descartarlo hay que consultar su número. Uno sin solicitud nunca se mandó, o su número es de otro. */
export const needsArca = (pending: StoredPending) => !isClosed(pending) && pending.solicitud !== undefined;

export interface DiscardQuestion {
  /** Ver `DiscardResult`. */
  readonly following?: StoredPending;
  readonly pending: StoredPending;
  /** Sin esto, no había número que consultar. */
  readonly seen?: NumberSeen;
}

export interface DiscardOptions
  extends
    Omit<LookUpOptions, 'abandoned' | 'exportHistory' | 'history'>,
    Required<Pick<LookUpOptions, 'exportHistory' | 'history'>> {
  /** `stop`: cortó la pregunta. Sin esto (`--confirmar`) no pregunta, y uno que recién ahora es dudoso no se descarta. */
  readonly ask?: (question: DiscardQuestion) => Promise<'no' | 'stop' | 'yes'>;
  /**
   * Envuelve toda la consulta del número, con la espera entre las dos: una sola espera para quien la muestra. `abandoned`
   * resuelto, se deja de consultar.
   */
  readonly consulting?: <T>(consult: (abandoned?: Promise<unknown>) => Promise<T>) => Promise<T>;
  readonly clock: Clock;
  /** El de toda la corrida. */
  readonly recorder: LocalRecorder;
  readonly store: PendingStore;
}

const notDiscarded = (
  reason: NotDiscardedReason,
  extra: Omit<Extract<DiscardResult, { kind: 'sin-descartar' }>, 'kind' | 'reason'> = {},
): DiscardResult => ({ ...extra, kind: 'sin-descartar', reason });

/** Descarta uno, si se puede. Una falla de la base no corta a los demás: vuelve como `base-no-disponible`. */
export async function discardPending(pending: StoredPending, options: DiscardOptions): Promise<DiscardResult> {
  if (pending.estado === 'emitido') {
    return { cae: pending.cae, kind: 'ya-emitido' };
  }

  if (pending.estado === 'descartado') {
    return notDiscarded('ya-descartado');
  }

  // Se cancela con `arcli programadas cancelar`.
  if (pending.estado === 'programado') {
    return notDiscarded('programado');
  }

  try {
    return needsArca(pending) ? await discardSent(pending, options) : await decide(pending, undefined, false, options);
  } catch (error) {
    if (error instanceof LocalDataError) {
      return notDiscarded('base-no-disponible', { failure: error.reason });
    }

    throw error;
  }
}

async function discardSent(pending: StoredPending, options: DiscardOptions): Promise<DiscardResult> {
  const { clock, store } = options;
  // Antes de consultar: lo que ARCA vio libre pudo ser bastante antes de que llegue su respuesta.
  const askedAt = clock.now();
  const sending = createPendingRecorder(store, { clock }).track(pending);
  const { consulting = (consult) => consult() } = options;
  const look = await consulting((abandoned) => lookUp(pending, sending, { ...options, abandoned }));

  switch (look.kind) {
    case 'issued':
      return closeIssued(pending, look, sending, options);
    case 'number-in-flight':
      return notDiscarded('en-viaje');
    case 'unknown':
      return notDiscarded('arca-no-contesta', { cause: look.cause });
    case 'seen':
      break;
  }

  const { event, seen } = look;
  const left = pending.enviadoEl === undefined ? undefined : sendingTimeLeft(pending.enviadoEl, askedAt);

  // Uno `enviando` lo cierra quien lo mandó. Los demás, con el número ocupado, ya no pueden salir con él.
  if (left !== undefined && (seen.kind === 'libre' || pending.estado === 'enviando')) {
    return notDiscarded('en-viaje', { left });
  }

  // Lo dudoso lo decide la persona: lo que se vea ahora se le muestra, y no cambia lo guardado.
  if (isDoubtful(pending)) {
    return decide(pending, seen, false, options);
  }

  const outcome = await store.record(pending, event);
  // El de otro pendiente ya lo registró `confirmed`.
  const wasRecorded = outcome.kind === 'not-allowed' && event.hecho === 'dudoso' && isDoubtful(outcome.pending);

  return outcome.kind === 'done' || wasRecorded
    ? decide(outcome.pending, seen, isDoubtful(outcome.pending), options)
    : changedByOther(outcome);
}

/** Pregunta, si hay a quién, y lo descarta solo si sigue como se mostró. */
async function decide(
  pending: StoredPending,
  seen: NumberSeen | undefined,
  isNewlyDoubtful: boolean,
  { ask, store }: DiscardOptions,
): Promise<DiscardResult> {
  if (!ask && isNewlyDoubtful) {
    return notDiscarded('dudoso', { seen });
  }

  const following = await followingOf(pending, store);
  const answer = ask ? await ask({ following, pending, seen }) : 'yes';

  if (answer !== 'yes') {
    return notDiscarded('cancelado', { seen, stopped: answer === 'stop' });
  }

  const { estado, hallazgo, motivo } = pending;
  const outcome = await store.record(pending, { hecho: 'descartado', visto: { estado, hallazgo, motivo } });

  return outcome.kind === 'done' ? { following, kind: 'descartado', seen } : changedByOther(outcome);
}

/** Otro ARCLI lo cambió entre que se leyó y se registró: vale lo que haya quedado. */
function changedByOther(outcome: PendingOutcome): DiscardResult {
  const pending = outcome.kind === 'not-found' ? undefined : outcome.pending;

  if (pending?.estado === 'emitido') {
    return { byOther: true, cae: pending.cae, kind: 'ya-emitido' };
  }

  return notDiscarded(pending?.estado === 'descartado' ? 'ya-descartado' : 'otro-arcli-lo-cambio');
}

/** Está emitido. */
async function closeIssued(
  { id }: StoredPending,
  look: Extract<Look, { kind: 'issued' }>,
  sending: PendingSending,
  { recorder, store }: DiscardOptions,
): Promise<DiscardResult> {
  const { cae, unidentifiedReceiver } = look;
  const { localRecord: report, pendingRecord: pending } = await saveIssued(look, sending, recorder);

  // Entre la consulta y el cierre, ese CAE pasó a ser de otro pendiente, u otro ARCLI empezó a mandar con ese número.
  if (pending?.closing === 'other-sale') {
    const now = await store.find(id);

    return now && isDoubtful(now)
      ? notDiscarded('dudoso', { seen: { hallazgo: { cae }, kind: 'repetido' } })
      : notDiscarded('en-viaje');
  }

  return { cae, kind: 'ya-emitido', recovered: { pending, report, unidentifiedReceiver } };
}
