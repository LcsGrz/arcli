import { isoDateToArcaDate } from '../../lib/dates/arca-date';
import type { Clock } from '../../lib/time/clock';
import { confirmedBillingResponse } from '../billing/billing-response';
import type { VoucherRequest } from '../billing/voucher-request';
import type { ArcliConfig } from '../config/config.schemas';
import { confirmedExportResponse } from '../export/export.response';
import type { ExportIssuedVoucher, ExportVoucherPayload, ExportVoucherQuery } from '../export/export.types';
import { LocalDataError, type LocalDataErrorReason } from '../local-data/local-data-error';
import type { IssuedVoucher, VoucherHistoryGateway } from '../vouchers/voucher-history';
import { recordFromBillingEmission, recordFromExportEmission } from '../vouchers/voucher-record.mapping';
import type { LocalRecorder, LocalSaveReport } from '../vouchers/voucher-record-saving';
import type { VoucherRecord } from '../vouchers/voucher-record-store';

import {
  createPendingRecorder,
  type PendingLook,
  type PendingSaveReport,
  type PendingSending,
} from './pending-recorder';
import type { PendingFindingInput, PendingOutcome, PendingStore, StoredPending } from './pending-store';
import { sendingTimeLeft } from './pending-times';
import { type ConfirmedVoucher, type RunCancellable, verifySent } from './pending-verification';
import { matchVoucher, type VoucherMatch } from './voucher-match';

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
  | 'ya-descartado';

/** Lo que se vio en su número: nada, otro comprobante, uno que puede ser este, o uno que ya es de otro pendiente. */
export type NumberSeen =
  | { readonly hallazgo: PendingFindingInput; readonly kind: 'dudoso' | 'otro' | 'repetido' }
  | { readonly kind: 'libre' };

export type DiscardResult =
  | {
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

const isClosed = ({ estado }: StoredPending) => estado === 'emitido' || estado === 'descartado';
const isDoubtful = ({ estado, motivo }: StoredPending) => estado === 'a-revisar' && motivo === 'dudoso';

/** Si antes de descartarlo hay que consultar su número. Uno sin solicitud nunca se mandó, o su número es de otro. */
export const needsArca = (pending: StoredPending) => !isClosed(pending) && pending.solicitud !== undefined;

export interface DiscardQuestion {
  readonly pending: StoredPending;
  /** Sin esto, no había número que consultar. */
  readonly seen?: NumberSeen;
}

export interface DiscardOptions {
  /** `stop`: cortó la pregunta. Sin esto (`--confirmar`) no pregunta, y uno que recién ahora es dudoso no se descarta. */
  readonly ask?: (question: DiscardQuestion) => Promise<'no' | 'stop' | 'yes'>;
  readonly cancellable?: RunCancellable;
  readonly clock: Clock;
  readonly emisor?: ArcliConfig['emisor'];
  readonly exportHistory: { getVoucher(query: ExportVoucherQuery): Promise<ExportIssuedVoucher | null> };
  readonly history: Pick<VoucherHistoryGateway, 'getVoucher'>;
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
  const look = await lookUp(pending, sending, options);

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

  const answer = ask ? await ask({ pending, seen }) : 'yes';

  if (answer !== 'yes') {
    return notDiscarded('cancelado', { seen, stopped: answer === 'stop' });
  }

  const { estado, hallazgo, motivo } = pending;
  const outcome = await store.record(pending, { hecho: 'descartado', visto: { estado, hallazgo, motivo } });

  return outcome.kind === 'done' ? { kind: 'descartado', seen } : changedByOther(outcome);
}

/** Otro ARCLI lo cambió entre que se leyó y se registró: vale lo que haya quedado. */
function changedByOther(outcome: PendingOutcome): DiscardResult {
  const pending = outcome.kind === 'not-found' ? undefined : outcome.pending;

  if (pending?.estado === 'emitido') {
    return { byOther: true, cae: pending.cae, kind: 'ya-emitido' };
  }

  return notDiscarded(pending?.estado === 'descartado' ? 'ya-descartado' : 'otro-arcli-lo-cambio');
}

type Look =
  | { readonly cause: unknown; readonly kind: 'unknown' }
  | { readonly event: PendingLook; readonly kind: 'seen'; readonly seen: NumberSeen }
  | {
      readonly cae: string;
      readonly kind: 'issued';
      readonly numero: number;
      readonly toRecord: () => undefined | VoucherRecord;
      readonly unidentifiedReceiver: boolean;
    }
  | { readonly kind: 'number-in-flight' };

function seenIn(event: PendingLook, isRepeated: boolean): NumberSeen {
  if (event.hecho === 'numero-libre') {
    return { kind: 'libre' };
  }

  return {
    hallazgo: event.hallazgo,
    kind: isRepeated ? 'repetido' : event.hecho === 'dudoso' ? 'dudoso' : 'otro',
  };
}

/** Qué tiene ARCA en su número. No lo registra, salvo que el CAE ya sea de otro pendiente (`confirmed`). */
async function verify<V extends ExportIssuedVoucher | IssuedVoucher>(
  sending: PendingSending,
  cancellable: RunCancellable | undefined,
  query: {
    readonly find: () => Promise<V | null | undefined>;
    readonly match: (voucher: V) => VoucherMatch;
    readonly toRecord: (confirmed: ConfirmedVoucher<V>) => undefined | VoucherRecord;
  },
): Promise<Look> {
  let blocker: Awaited<ReturnType<PendingSending['confirmed']>>;
  let cause: unknown;
  let event: PendingLook | undefined;

  const { confirmed } = await verifySent<V>({
    cancellable,
    find: async () => {
      try {
        return await query.find();
      } catch (error) {
        cause = error;
        throw error;
      }
    },
    match: query.match,
    queued: {
      async confirmed(issued, stop) {
        blocker = await sending.confirmed(issued, stop);

        if (blocker === 'cae-of-other-pending') {
          event = { hallazgo: issued.hallazgo, hecho: 'dudoso' };
        }

        return blocker;
      },
      async looked(seen) {
        event = seen;
      },
    },
  });

  if (confirmed) {
    const { cae, unidentifiedReceiver, voucher } = confirmed;

    return {
      cae,
      kind: 'issued',
      numero: voucher.number,
      toRecord: () => query.toRecord(confirmed),
      unidentifiedReceiver,
    };
  }

  if (event) {
    return { event, kind: 'seen', seen: seenIn(event, blocker !== undefined) };
  }

  return blocker === 'number-in-flight' ? { kind: 'number-in-flight' } : { cause, kind: 'unknown' };
}

function lookUp(pending: StoredPending, sending: PendingSending, options: DiscardOptions): Promise<Look> {
  const { cancellable, emisor, exportHistory, history } = options;
  const { contexto = {}, lote, servicio } = pending;

  // El servicio y la solicitud se guardan juntos: el tipo no lo sabe.
  if (servicio === 'wsfex') {
    const sent = pending.solicitud as ExportVoucherPayload;

    return verify<ExportIssuedVoucher>(sending, cancellable, {
      find: () =>
        exportHistory.getVoucher({ arcaType: sent.Cbte_Tipo, number: sent.Cbte_nro, pointOfSale: sent.Punto_vta }),
      match: (arca) => matchVoucher({ arca, sent, service: 'wsfex' }),
      toRecord: ({ cae, voucher }) =>
        recordFromExportEmission(
          {
            display: {
              associatedVoucher: contexto.asociadoFecha
                ? { date: isoDateToArcaDate(contexto.asociadoFecha) }
                : undefined,
              countryName: contexto.paisNombre,
              unitNames: {},
            },
            dryRun: false,
            payload: sent,
            response: confirmedExportResponse(cae, voucher.caeExpiration),
          },
          { clienteId: contexto.clienteId, emisor },
        ),
    });
  }

  const sent = pending.solicitud as VoucherRequest;

  return verify<IssuedVoucher>(sending, cancellable, {
    find: () => history.getVoucher(sent.CbteDesde, sent.PtoVta, sent.CbteTipo),
    match: (arca) => matchVoucher({ arca, sent, service: 'wsfe' }),
    toRecord: ({ cae, voucher }) =>
      recordFromBillingEmission(
        {
          dryRun: false,
          payload: sent,
          response: confirmedBillingResponse(cae, voucher),
          voucherNumber: sent.CbteDesde,
        },
        {
          clienteId: contexto.clienteId,
          condicionVenta: contexto.condicionVenta,
          descripcion: contexto.descripcion,
          emisor,
          loteId: lote?.id,
          receptorDomicilio: contexto.receptorDomicilio,
          receptorNombre: contexto.receptorNombre,
        },
      ),
  });
}

/** Está emitido: primero se guarda el comprobante y después se cierra, para que un corte en el medio no lo pierda. */
async function closeIssued(
  { id }: StoredPending,
  { cae, numero, toRecord, unidentifiedReceiver }: Extract<Look, { kind: 'issued' }>,
  sending: PendingSending,
  { recorder, store }: DiscardOptions,
): Promise<DiscardResult> {
  const report = await recorder.save(toRecord);
  const pending = await sending.answered(() => ({ cae, numero }));

  // Entre la consulta y el cierre, ese CAE pasó a ser de otro pendiente, u otro ARCLI empezó a mandar con ese número.
  if (pending?.closing === 'other-sale') {
    const now = await store.find(id);

    return now && isDoubtful(now)
      ? notDiscarded('dudoso', { seen: { hallazgo: { cae }, kind: 'repetido' } })
      : notDiscarded('en-viaje');
  }

  return { cae, kind: 'ya-emitido', recovered: { pending, report, unidentifiedReceiver } };
}
