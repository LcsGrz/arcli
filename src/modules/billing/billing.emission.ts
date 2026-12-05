import type { Clock } from '../../lib/time/clock';
import type { ClientStore } from '../clients/client-store';
import { clientToTouch, createClientSaver } from '../clients/client-to-save';
import { markSavedClientUse } from '../clients/saved-client-use';
import { recordFromBillingEmission } from '../vouchers/voucher-record.mapping';
import { createLocalRecorder, type LocalSaveReport, withLocalRecords } from '../vouchers/voucher-record-saving';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import { type BatchScope, type EmissionOutcome, emitBatch, notifyEmitted, type OnEmitted } from './billing.batch-run';
import { shouldEmit } from './billing.emit-decision';
import type { BillingPreviewItem } from './billing.preview';
import { clientDataFromBillingInput } from './billing.save-client';
import type { BillingCommandInput } from './billing.schemas';
import { type BillingEmissionGateway, BillingService } from './billing.service';
import type { BillingExecutionResult, BillingRuntime } from './billing.types.internal';
import type { EmissionInterruption } from './emission-interruption';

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
      readonly preview?: BillingExecutionResult;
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
   * nunca cambia la emisión. Sin base, no se anota. Con `create` y `findByDocument`, también guarda el receptor como
   * cliente (`--guardar-cliente`, CLIENTES-1 PR 5) después del CAE y antes de guardar el comprobante, así queda
   * vinculado; si falla, `savedClientNotice` en el resultado y el comprobante se guarda sin vínculo.
   */
  readonly clients?: Pick<ClientStore, 'touch'> & Partial<Pick<ClientStore, 'create' | 'findByDocument'>>;
  readonly gateway: BillingEmissionGateway;
  readonly items: readonly BillingEmissionItem[];
  /** El mismo para todos los comprobantes de un `--cargar` con varios (lo arma quien llama). Uno suelto, sin lote. */
  readonly loteId?: string;
  /** Cada comprobante, apenas ARCA lo responde y antes de seguir con el proximo. Tambien un rechazo. Ver `OnEmitted`. */
  readonly onEmitted?: OnEmitted<BillingExecutionResult>;
  /**
   * La base de esta computadora (LIBRO-1): cada comprobante con CAE se guarda apenas ARCA contesta, antes de seguir con
   * el próximo, y lo que pasó vuelve en `localRecord`. Un guardado que falla no cambia la emisión. Sin base, no se guarda.
   */
  readonly records?: VoucherRecordStore;
  readonly runtime: BillingRuntime;
  readonly scope: BatchScope;
}

/**
 * Emite A, B, C y FCE, de a uno y en orden. Nunca tira: si se corta devuelve lo procesado (en un lote mixto, tambien
 * las vistas previas) y el error, para que quien llama entregue lo emitido antes de informarlo.
 */
export async function emitBilling(options: EmitBillingOptions): Promise<EmissionOutcome<BillingExecutionResult>> {
  const { gateway, items, loteId, onEmitted, runtime, scope } = options;
  const service = new BillingService({ clock: options.clock });
  // Afuera de la carrera con `abandoned` de `emitBatch` (en `onAnswered`): esperar a la base nunca deja sin confirmar
  // algo que ya tiene CAE (diseño 2.1.1). Con Ctrl+C, el guardado se deja de esperar.
  const recorder = createLocalRecorder(options.records, {
    abandoned: options.abandoned,
    onSaving: options.onSaving,
  });
  const reports = new Map<BillingExecutionResult, LocalSaveReport>();
  const useFailures = new Map<BillingExecutionResult, unknown>();
  const saveClient = createClientSaver(options.clients);
  const clientSaves = new Map<BillingExecutionResult, Awaited<ReturnType<typeof saveClient>>>();

  const outcome = await emitBatch({
    emit: async (item, _position, beforeSending) => {
      if (item.kind === 'preview') {
        return item.result;
      }

      const { input, preview, warnings } = item;

      return service.emit({ beforeSending, gateway, input, preview, runtime, warnings });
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
      // `--guardar-cliente` (CLIENTES-1 PR 5): solo con CAE, y antes de guardar el comprobante para que quede vinculado.
      const clientSave =
        input.saveClient && result.response.cae
          ? await saveClient(clientDataFromBillingInput(input, options.clock.now()))
          : undefined;

      if (clientSave) {
        clientSaves.set(result, clientSave);
      }

      const link = input.savedClient ?? clientSave?.link;
      const report = await recorder.save(() =>
        recordFromBillingEmission(result, {
          descripcion: input.pdfDescription,
          clienteId: link?.id,
          loteId,
          receptorDomicilio: input.receiverAddress,
          receptorNombre: input.receiverName,
        }),
      );

      if (report) {
        reports.set(result, report);
      }

      const useFailure = await markSavedClientUse(options.clients, clientToTouch(link), result.response.cae);

      if (useFailure !== undefined) {
        useFailures.set(result, useFailure);
      }
    },
    scope,
  });

  return {
    ...outcome,
    results: withLocalRecords(outcome.results, reports).map((result, position) => {
      const answered = outcome.results[position]!;
      const failure = useFailures.get(answered);
      const clientSave = clientSaves.get(answered);

      if (failure === undefined && clientSave === undefined) {
        return result;
      }

      return {
        ...result,
        ...(clientSave?.link ? { savedClient: clientSave.link } : {}),
        ...(clientSave?.notice ? { savedClientNotice: clientSave.notice } : {}),
        ...(failure === undefined ? {} : { savedClientUseFailed: failure }),
      };
    }),
  };
}
