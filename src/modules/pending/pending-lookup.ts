import { isoDateToArcaDate } from '../../lib/dates/arca-date';
import { parseBillingItems } from '../billing/billing.items';
import type { BillingJsonInput } from '../billing/billing.json-input';
import { confirmedBillingResponse } from '../billing/billing-response';
import type { VoucherRequest } from '../billing/voucher-request';
import type { ArcliConfig } from '../config/config.schemas';
import { confirmedExportResponse } from '../export/export.response';
import type { ExportIssuedVoucher, ExportVoucherPayload, ExportVoucherQuery } from '../export/export.types';
import type { IssuedVoucher, VoucherHistoryGateway } from '../vouchers/voucher-history';
import { itemsFromJson } from '../vouchers/voucher-item.json-input';
import { recordFromBillingEmission, recordFromExportEmission } from '../vouchers/voucher-record.mapping';
import type { LocalRecorder, LocalSaveReport } from '../vouchers/voucher-record-saving';
import type { VoucherRecord } from '../vouchers/voucher-record-store';

import type { PendingLook, PendingSaveReport, PendingSending } from './pending-recorder';
import type { PendingFindingInput, StoredPending } from './pending-store';
import { type ConfirmedVoucher, type RunCancellable, verifySent } from './pending-verification';
import { matchVoucher, type VoucherMatch } from './voucher-match';

/*
 * Consultar en ARCA el número de uno que ya está en la cola, antes de descartarlo o de reintentarlo. Nunca manda nada.
 */

/** Lo que se vio en su número: nada, otro comprobante, uno que puede ser este, o uno que ya es de otro pendiente. */
export type NumberSeen =
  | { readonly hallazgo: PendingFindingInput; readonly kind: 'dudoso' | 'otro' | 'repetido' }
  | { readonly kind: 'libre' };

/**
 * `unknown`: no se pudo saber. `number-in-flight`: lo que hay en su número coincide, pero otro pendiente se está mandando
 * con el mismo número y puede ser suyo.
 */
export type Look =
  | { readonly cause: unknown; readonly kind: 'unknown' }
  | { readonly event: PendingLook; readonly kind: 'seen'; readonly seen: NumberSeen }
  | {
      readonly cae: string;
      readonly kind: 'issued';
      readonly numero: number;
      readonly toRecord: () => undefined | VoucherRecord;
      readonly unidentifiedReceiver: boolean;
      readonly voucher: ExportIssuedVoucher | IssuedVoucher;
    }
  | { readonly cae: string; readonly kind: 'number-in-flight'; readonly numero: number };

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
  { abandoned, cancellable }: Pick<LookUpOptions, 'abandoned' | 'cancellable'>,
  query: {
    readonly find: () => Promise<V | null | undefined>;
    readonly match: (voucher: V) => VoucherMatch;
    readonly toRecord: (confirmed: ConfirmedVoucher<V>) => undefined | VoucherRecord;
  },
): Promise<Look> {
  let blocker: Awaited<ReturnType<PendingSending['confirmed']>>;
  let inFlight: Extract<Look, { kind: 'number-in-flight' }> | undefined;
  let cause: unknown;
  let event: PendingLook | undefined;

  const { confirmed } = await verifySent<V>({
    abandoned,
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
        } else if (blocker === 'number-in-flight') {
          inFlight = { cae: issued.cae, kind: blocker, numero: issued.numero };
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
      voucher,
    };
  }

  if (event) {
    return { event, kind: 'seen', seen: seenIn(event, blocker !== undefined) };
  }

  return inFlight ?? { cause, kind: 'unknown' };
}

/** Lo que pasó al guardar en esta computadora uno que ya estaba emitido, y al cerrar su pendiente. */
export interface IssuedSave {
  readonly localRecord?: LocalSaveReport;
  readonly pendingRecord?: PendingSaveReport;
}

/** Está emitido: primero se guarda el comprobante y después se cierra, para que un corte en el medio no lo pierda. */
export async function saveIssued(
  { cae, numero, toRecord }: Extract<Look, { readonly kind: 'issued' }>,
  sending: PendingSending,
  recorder: LocalRecorder,
): Promise<IssuedSave> {
  const localRecord = await recorder.save(toRecord);
  const pendingRecord = await sending.answered(() => ({ cae, numero }));

  return { ...(localRecord && { localRecord }), ...(pendingRecord && { pendingRecord }) };
}

export interface LookUpOptions {
  /** Si se resuelve, se deja de consultar. */
  readonly abandoned?: Promise<unknown>;
  readonly cancellable?: RunCancellable;
  readonly emisor?: ArcliConfig['emisor'];
  /** El de la E y el de los demás: sin el del pendiente, no se sabe (`unknown`). */
  readonly exportHistory?: { getVoucher(query: ExportVoucherQuery): Promise<ExportIssuedVoucher | null> };
  readonly history?: Pick<VoucherHistoryGateway, 'getVoucher'>;
}

function required<G>(gateway: G | undefined): G {
  if (gateway === undefined) {
    throw new Error('Falta con qué consultar el número de ese pendiente en ARCA.');
  }

  return gateway;
}

/** Consulta el número con que se mandó `pending`, que tiene que tener su solicitud. Lo que vea lo registra quien llama. */
export function lookUp(pending: StoredPending, sending: PendingSending, options: LookUpOptions): Promise<Look> {
  const { emisor, exportHistory, history } = options;
  const { contexto = {}, lote, servicio } = pending;

  // El servicio y la solicitud se guardan juntos: el tipo no lo sabe.
  if (servicio === 'wsfex') {
    const sent = pending.solicitud as ExportVoucherPayload;

    return verify<ExportIssuedVoucher>(sending, options, {
      find: () =>
        required(exportHistory).getVoucher({
          arcaType: sent.Cbte_Tipo,
          number: sent.Cbte_nro,
          pointOfSale: sent.Punto_vta,
        }),
      match: (arca) => matchVoucher({ arca, resent: pending.enviadoAntes ? {} : undefined, sent, service: 'wsfex' }),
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
  // Los ítems son solo de la entrada: ARCA no los recibe.
  const { items } = (pending.entrada ?? {}) as BillingJsonInput;

  return verify<IssuedVoucher>(sending, options, {
    find: () => required(history).getVoucher(sent.CbteDesde, sent.PtoVta, sent.CbteTipo),
    match: (arca) => matchVoucher({ arca, sent, service: 'wsfe' }),
    toRecord: ({ cae, voucher }) =>
      recordFromBillingEmission(
        {
          dryRun: false,
          items: items && parseBillingItems(itemsFromJson(items)),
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
