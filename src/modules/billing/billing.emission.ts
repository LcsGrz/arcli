import type { Clock } from '../../lib/time/clock';
import type { ClientStore } from '../clients/client-store';
import {
  createClientSaver,
  type EmittedClientSave,
  isVoucherLinkable,
  type SaveClientSkipReason,
  savedClientLinkOf,
} from '../clients/client-to-save';
import { describeSaveClientSkip } from '../clients/client-warnings.presenter';
import { markSavedClientUse } from '../clients/saved-client-use';
import type { ArcliConfig } from '../config/config.schemas';
import { createPendingRecorder, pendingAnswerOf, type PendingSaveReport } from '../pending/pending-recorder';
import type { PendingStore } from '../pending/pending-store';
import { verifySent } from '../pending/pending-verification';
import { createRepeatedSaleGuard, type SaleToSend } from '../pending/repeated-sale';
import { matchVoucher } from '../pending/voucher-match';
import type { VoucherHistoryGateway } from '../vouchers/voucher-history';
import { recordFromBillingEmission } from '../vouchers/voucher-record.mapping';
import { createLocalRecorder, type LocalSaveReport, withLocalRecords } from '../vouchers/voucher-record-saving';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import {
  type BatchScope,
  type EmissionOutcome,
  emitBatch,
  notifyEmitted,
  type OnEmitted,
  type RetriedPending,
} from './billing.batch-run';
import { shouldEmit } from './billing.emit-decision';
import { pendingFromBilling } from './billing.pending';
import type { BillingPreviewItem } from './billing.preview';
import { clientDataFromBillingInput } from './billing.save-client';
import type { BillingCommandInput } from './billing.schemas';
import { type BillingEmissionGateway, BillingService } from './billing.service';
import type { BillingExecutionResult, BillingRuntime } from './billing.types.internal';
import { toUnsentBilling } from './billing.unsent';
import type { EmissionInterruption } from './emission-interruption';
import { resolveSaleCondition } from './sale-condition';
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
  // Afuera de la carrera con `abandoned` de `emitBatch` (en `onAnswered`): esperar a la base nunca deja sin confirmar
  // algo que ya tiene CAE (diseño 2.1.1). Con Ctrl+C, el guardado se deja de esperar.
  const recorder = createLocalRecorder(options.records, {
    abandoned: options.abandoned,
    onSaving: options.onSaving,
  });
  const reports = new Map<BillingExecutionResult, LocalSaveReport>();
  const useFailures = new Map<BillingExecutionResult, unknown>();
  const pendingReports = new Map<BillingExecutionResult, PendingSaveReport>();
  const pending = options.pending && {
    answerOf: ({ response, voucherNumber }: BillingExecutionResult) => pendingAnswerOf(response, voucherNumber!),
    onReport: (result: BillingExecutionResult, report: PendingSaveReport) => pendingReports.set(result, report),
    recorder: createPendingRecorder(options.pending, options),
    retried: options.retried,
  };
  // Como el guardado del comprobante: afuera de la carrera de `emitBatch` y con Ctrl+C se deja de esperar.
  const saveClient = createClientSaver(
    { clients: options.clients, vouchers: options.records },
    { abandoned: options.abandoned, onSaving: options.onSaving },
  );
  const clientSaves = new Map<BillingExecutionResult, EmittedClientSave>();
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
          recorder,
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
      const report = await recorder.save(() =>
        recordFromBillingEmission(result, {
          condicionVenta: resolveSaleCondition(input, runtime.config),
          descripcion: input.pdfDescription,
          clienteId: input.savedClient?.id,
          emisor: runtime.config.emisor,
          loteId,
          receptorDomicilio: input.receiverAddress,
          receptorNombre: input.receiverName,
        }),
      );

      if (report) {
        reports.set(result, report);
      }

      // `--guardar-cliente` (CLIENTES-1 PR 5): con CAE y con el comprobante ya guardado, que se vincula por su CAE.
      if (input.saveClient && cae) {
        clientSaves.set(
          result,
          isVoucherLinkable(report)
            ? await saveClient(() => clientDataFromBillingInput(input, options.clock.now()), cae)
            : { result: { kind: 'voucher-not-saved' } },
        );
      }

      if (input.saveClientSkipped && cae) {
        skips.set(result, input.saveClientSkipped);
      }

      const useFailure = await markSavedClientUse(options.clients, input.savedClient, cae);

      if (useFailure !== undefined) {
        useFailures.set(result, useFailure);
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
    results: withLocalRecords(outcome.results, reports, pendingReports).map((result, position) => {
      const answered = outcome.results[position]!;
      const failure = useFailures.get(answered);
      const clientSave = clientSaves.get(answered);
      const link = savedClientLinkOf(clientSave);
      // Un comprobante del lote que se salteó: lo dice en sus `avisos` (también en stderr), solo si tiene CAE.
      const skipped = skips.get(answered);

      if (failure === undefined && clientSave === undefined && skipped === undefined) {
        return result;
      }

      return {
        ...result,
        ...(link ? { savedClient: link } : {}),
        ...(clientSave ? { savedClientSave: clientSave } : {}),
        ...(skipped === undefined
          ? {}
          : { savedClientSkipped: skipped, warnings: [...(result.warnings ?? []), describeSaveClientSkip(skipped)] }),
        ...(failure === undefined ? {} : { savedClientUseFailed: failure }),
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
