import type { Clock } from '../../lib/time/clock';
import { resolveSaleCondition } from '../catalog/sale-condition';
import type { ClientStore } from '../clients/client-store';
import type { SaveClientSkipReason } from '../clients/client-to-save';
import { describeSaveClientSkip } from '../clients/client-warnings.presenter';
import type { ArcliConfig } from '../config/config.schemas';
import {
  type AfterEmission,
  createEmissionSavers,
  saveAfterEmission,
  withAfterEmission,
} from '../emission/after-emission';
import type { EmissionInterruption } from '../emission/emission-interruption';
import { type EmissionOutcome, notifyEmitted, type OnEmitted } from '../emission/emission-outcome';
import { type BatchScope, emitBatch, type RetriedPending } from '../emission/emit-batch';
import { shouldEmit } from '../emission/emit-decision';
import type { ItemStore } from '../items/item-store';
import { createPendingRecorder, pendingAnswerOf, type PendingSaveReport } from '../pending/pending-recorder';
import type { PendingStore } from '../pending/pending-store';
import { verifySent } from '../pending/pending-verification';
import { createRepeatedSaleGuard, type SaleToSend } from '../pending/repeated-sale';
import { matchVoucher } from '../pending/voucher-match';
import type { VoucherHistoryGateway } from '../vouchers/voucher-history';
import { recordFromBillingEmission } from '../vouchers/voucher-record.mapping';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import { usedDescription } from './billing.items';
import { pendingFromBilling } from './billing.pending';
import type { BillingPreviewItem } from './billing.preview';
import { clientDataFromBillingInput } from './billing.save-client';
import type { BillingCommandInput } from './billing.schemas';
import { type BillingEmissionGateway, BillingService } from './billing.service';
import type { BillingExecutionResult, BillingRuntime } from './billing.types.internal';
import { toUnsentBilling } from './billing.unsent';
import type { VoucherRequest } from './voucher-request';

/** Un comprobante previsualizado, despues de preguntar (o no) si se emite. */
export interface BillingDecidedItem extends BillingPreviewItem {
  /** Alguien vio su vista previa y confirmo: se emite su solicitud tal cual (ARQ-21). */
  readonly confirmed?: boolean;
}

/**
 * Un lugar del lote al emitir: un comprobante que se emite, o la vista previa de uno que no. La vista previa no trae
 * la entrada: no hay con que emitirla.
 */
export type BillingEmissionItem =
  | {
      readonly index: number;
      readonly input: BillingCommandInput;
      readonly kind: 'emission';
      /** La que se confirmo. Sin ella se arma al emitir. */
      readonly preview?: Pick<BillingExecutionResult, 'payload'>;
      /** El numero con que ya se mando, si se reintenta. Sin el, se pide al emitir. */
      readonly voucherNumber?: number;
      readonly warnings: readonly string[];
    }
  | { readonly index: number; readonly kind: 'preview'; readonly result: BillingExecutionResult };

/** Que se emite y que queda en vista previa, segun cada entrada (`shouldEmit`), en el orden del lote. */
export function planBillingEmission(items: readonly BillingDecidedItem[]): BillingEmissionItem[] {
  return items.map(({ confirmed, index, input, preview, warnings }) =>
    shouldEmit(input)
      ? { index, input, kind: 'emission', preview: confirmed ? preview : undefined, warnings }
      : { index, kind: 'preview', result: preview },
  );
}

export interface EmitBillingOptions extends EmissionInterruption {
  readonly clock: Clock;
  /**
   * La base de clientes, para anotar el último uso del cliente guardado (`--cliente`, CLIENTES-1 PR 3) después del CAE,
   * aunque falle el guardado del comprobante; no si ARCA lo rechaza. Si falla, `savedClientUseFailed` en el resultado:
   * nunca cambia la emisión. Sin base, no se anota. Con `create`, `findByDocument` y `list`, también guarda el
   * receptor como cliente (`--guardar-cliente`, CLIENTES-1 PR 5): después de guardar el comprobante, y lo vincula con
   * `linkClient` (el mismo camino que el asistente). Lo que pase queda en `savedClientSave`: nunca cambia la emisión.
   */
  readonly clients?: Pick<ClientStore, 'touch'> & Partial<Pick<ClientStore, 'create' | 'findByDocument' | 'list'>>;
  readonly gateway: BillingEmissionGateway;
  /** Con que consultar en ARCA el numero de uno que se mando sin respuesta clara. Sin esto, queda sin confirmar. */
  readonly history?: Pick<VoucherHistoryGateway, 'getVoucher'>;
  readonly items: readonly BillingEmissionItem[];
  /** El mismo para todos los comprobantes de un `--cargar` con varios (lo arma quien llama). Uno suelto, sin lote. */
  readonly loteId?: string;
  /** Cada comprobante, apenas ARCA lo responde y antes de seguir con el proximo. Tambien un rechazo. Ver `OnEmitted`. */
  readonly onEmitted?: OnEmitted<BillingExecutionResult>;
  /**
   * La cola de pendientes: cada comprobante se guarda antes de mandarlo a ARCA y se cierra con lo que conteste. Si no se
   * puede guardar o cerrar, la emisión no cambia y vuelve en `pendingRecord`. Sin cola, no se guarda.
   */
  readonly pending?: PendingStore;
  /**
   * Los pendientes de `EmissionOutcome.repeated` que la persona ya vio, y contestó que lo suyo es otra venta: no frenan de
   * nuevo.
   */
  readonly seenSales?: readonly string[];
  /**
   * La base de esta computadora (LIBRO-1): cada comprobante con CAE se guarda apenas ARCA contesta, antes de seguir con
   * el próximo, y lo que pasó vuelve en `localRecord`. Un guardado que falla no cambia la emisión. Sin base, no se guarda.
   */
  readonly records?: VoucherRecordStore;
  /** El unico comprobante ya estaba en `pending` y se reintenta. Ver `emitBatch`. */
  readonly retried?: RetriedPending;
  /**
   * Con la config de la corrida: el emisor y la condición de venta por defecto, que van en el PDF y ARCA no tiene, se
   * guardan con cada comprobante como estaban al emitir.
   */
  readonly runtime: BillingRuntime & { readonly config: Pick<ArcliConfig, 'condicionVenta' | 'emisor'> };
  /** Los ítems guardados, para anotar el último uso de los que se facturaron, como el del cliente. Sin base, no se anota. */
  readonly savedItems?: Pick<ItemStore, 'touch'>;
  readonly scope: BatchScope;
}

/**
 * Emite A, B, C y FCE, de a uno y en orden. Nunca tira: si se corta devuelve lo procesado (en un lote mixto, tambien
 * las vistas previas) y el error, para que quien llama entregue lo emitido antes de informarlo. Si ARCA no contesta, en
 * `unsent` van los que se pueden dejar pendientes: los que no se mandaron, sin las vistas previas.
 */
export async function emitBilling(options: EmitBillingOptions): Promise<EmissionOutcome<BillingExecutionResult>> {
  const { gateway, history, items, loteId, onEmitted, runtime, scope } = options;
  const service = new BillingService({ clock: options.clock });
  const savers = createEmissionSavers(options);
  const saved = new Map<BillingExecutionResult, AfterEmission>();
  const pendingReports = new Map<BillingExecutionResult, PendingSaveReport>();
  const pending = options.pending && {
    answerOf: ({ response, voucherNumber }: BillingExecutionResult) => pendingAnswerOf(response, voucherNumber),
    onReport: (result: BillingExecutionResult, report: PendingSaveReport) => pendingReports.set(result, report),
    recorder: createPendingRecorder(options.pending, options),
    retried: options.retried,
  };
  const skips = new Map<BillingExecutionResult, SaveClientSkipReason>();

  /** Lo que se va a mandar, para compararlo con lo que quedo sin confirmar. Uno que no se puede armar falla al emitirlo. */
  function toSale(item: BillingEmissionItem): readonly SaleToSend[] {
    if (item.kind === 'preview') {
      return [];
    }

    try {
      return [
        { index: item.index, request: item.preview?.payload ?? service.buildVoucherPayload(item.input, runtime) },
      ];
    } catch {
      return [];
    }
  }

  // Al reintentar uno de la cola no: ya se sabe cual es.
  const guard =
    options.pending && history && !options.retried
      ? createRepeatedSaleGuard({
          ...options,
          emisor: runtime.config.emisor,
          history,
          recorder: savers.recorder,
          seen: options.seenSales,
          store: options.pending,
        })
      : undefined;

  /** Lo que se esta por mandar de cada uno, con su numero. */
  const requests = new Map<BillingEmissionItem, VoucherRequest>();

  const outcome = await emitBatch<BillingEmissionItem, BillingExecutionResult>({
    emit: async (item, _position, beforeSending, saveBeforeSending) => {
      if (item.kind === 'preview') {
        return item.result;
      }

      const { index, input, preview, voucherNumber, warnings } = item;

      return service.emit({
        beforeSending,
        gateway,
        input,
        preview,
        runtime,
        saveBeforeSending: (request) => {
          requests.set(item, request);

          return saveBeforeSending(
            () =>
              pendingFromBilling({
                config: runtime.config,
                input,
                lote: loteId === undefined ? undefined : { id: loteId, orden: index },
                request,
              }),
            request,
          );
        },
        voucherNumber,
        warnings,
      });
    },
    interruption: options,
    isIssued: ({ dryRun, response }) => !dryRun && Boolean(response.cae),
    items,
    onAnswered: async (item, result, position) => {
      if (item.kind !== 'emission') {
        return;
      }

      await notifyEmitted(onEmitted, result, position);

      const { input } = item;
      const { cae } = result.response;

      saved.set(
        result,
        await saveAfterEmission(savers, {
          buildClient: input.saveClient && (() => clientDataFromBillingInput(input, options.clock.now())),
          buildRecord: () =>
            recordFromBillingEmission(result, {
              condicionVenta: resolveSaleCondition(input, runtime.config),
              descripcion: usedDescription(input),
              clienteId: input.savedClient?.id,
              emisor: runtime.config.emisor,
              loteId,
              receptorDomicilio: input.receiverAddress,
              receptorNombre: input.receiverName,
            }),
          cae,
          items: input.items,
          savedClient: input.savedClient,
        }),
      );

      if (input.saveClientSkipped && cae) {
        skips.set(result, input.saveClientSkipped);
      }
    },
    pending,
    repeated: guard && {
      check: () => guard.check(items.flatMap(toSale)),
      environment: runtime.environment,
      recheck: ({ index }, request, onlyThis) => guard.recheck(index, request, onlyThis),
    },
    scope,
    verify:
      history &&
      (async (item, { notice, queued }) => {
        const request = requests.get(item);

        if (item.kind !== 'emission' || !request) {
          return {};
        }

        const { input, warnings } = item;
        const { confirmed, ...check } = await verifySent({
          abandoned: options.abandoned,
          cancellable: options.cancellable,
          find: () => history.getVoucher(request.CbteDesde, request.PtoVta, request.CbteTipo),
          match: (arca) => matchVoucher({ arca, sent: request, service: 'wsfe' }),
          queued,
        });

        if (!confirmed) {
          return check;
        }

        const { cae, unidentifiedReceiver, voucher } = confirmed;

        return {
          confirmed: service.confirmedResult(
            { input, runtime, warnings },
            { cae, notice: notice(unidentifiedReceiver), request, voucher },
          ),
        };
      }),
  });

  return {
    ...('error' in outcome
      ? {
          error: outcome.error,
          ...(outcome.repeated && { repeated: outcome.repeated }),
          unsent: outcome.notSent && unsentOf(outcome.notSent, options),
        }
      : {}),
    results: withAfterEmission(outcome.results, saved, pendingReports).map((result, position) => {
      // Un comprobante del lote que se salteó: lo dice en sus `avisos` (también en stderr), solo si tiene CAE.
      const original = outcome.results[position];
      const skipped = original && skips.get(original);

      return skipped === undefined
        ? result
        : {
            ...result,
            savedClientSkipped: skipped,
            warnings: [...(result.warnings ?? []), describeSaveClientSkip(skipped)],
          };
    }),
  };
}

function unsentOf(
  { cause, items }: { readonly cause: unknown; readonly items: readonly BillingEmissionItem[] },
  options: Pick<EmitBillingOptions, 'clock' | 'loteId' | 'runtime'>,
) {
  return toUnsentBilling(
    items.flatMap((item) =>
      item.kind === 'emission'
        ? [
            {
              error: cause,
              index: item.index,
              input: item.input,
              // Sin fecha escrita, la del comprobante es el día en que se armó la vista previa que se confirmó.
              today: item.input.billingDate ? undefined : item.preview?.payload.CbteFch,
            },
          ]
        : [],
    ),
    { clock: options.clock, loteId: options.loteId, runtime: options.runtime },
  );
}
