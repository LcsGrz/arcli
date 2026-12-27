import type { Clock } from '../../lib/time/clock';
import type { ArcliConfig } from '../config/config.schemas';
import type { FceObligationGateway } from '../fce/fce-obligation';
import type { FceRegistryGateway } from '../fce/fce-registry';
import type { ParametersGateway } from '../parameters/parameters';
import type { SavedWarnings } from '../saved-warnings/saved-warnings';
import { billingToIssue } from '../saved-warnings/voucher-to-issue';
import type { VoucherHistoryGateway } from '../vouchers/voucher-history';

import {
  checkAssociatedInArca,
  checkFceCancellationInRegistry,
  type ReadAssociated,
} from './billing.associated-lookup';
import type { BatchItemError } from './billing.batch';
import { type BatchPlan, prepareBatch, settleBatch } from './billing.batch-run';
import type { OfficialRate } from './billing.currency';
import {
  type BillingPreparationGateways,
  prepareBillingInput,
  resolveFceWarningsInOrder,
  withQuotationsOncePerBatch,
} from './billing.prepare';
import type { BillingCommandInput } from './billing.schemas';
import { BillingService } from './billing.service';
import type { BillingExecutionResult, BillingRuntime } from './billing.types.internal';
import { withVoucherType } from './billing.voucher-kind';
import { isEnvironmentError } from './voucher-review';

/** Lo que consulta la vista previa. Ninguna de estas llamadas emite, y no hay con que emitir. */
export interface BillingPreviewGateways extends BillingPreparationGateways {
  readonly fce: FceObligationGateway;
  /** Para avisar si el comprador no rechazó el asociado de una nota FCE de anulación. */
  readonly fceRegistry: Pick<FceRegistryGateway, 'getVoucherState'>;
  /**
   * Para consultar el comprobante asociado de una nota antes de la vista previa; si ARCA no lo tiene, el ultimo
   * numero de su punto de venta dice si es de web service (ver `classifyAssociatedPointOfSale`).
   */
  readonly history: Pick<VoucherHistoryGateway, 'getLastNumber' | 'getVoucher'>;
  /** Los puntos de venta de web service del emisor, para un asociado que ARCA no tiene. */
  readonly salesPoints?: Pick<ParametersGateway, 'getSalesPoints'>;
}

export interface PreviewBillingOptions {
  /** El asociado que quien llama ya consulto: la nota que lo lleva se controla igual, sin consultarlo de nuevo. */
  readonly associated?: ReadAssociated;
  readonly clock: Clock;
  /** Avisos de quien llama (certificado, flags salteados): van antes que los de cada comprobante. */
  readonly extraWarnings?: readonly string[];
  readonly gateways: BillingPreviewGateways;
  /** Los avisos de quien llama que dependen de cada entrada, como los del email. */
  readonly inputWarnings?: (input: BillingCommandInput) => readonly string[];
  /** Si es programado: la cotización que no lleva escrita. */
  readonly officialRate?: OfficialRate;
  /** Los avisos que salen de lo guardado en esta computadora (`findSavedWarnings`). */
  readonly savedWarnings?: SavedWarnings;
  /** Si los avisos nombran los flags o la clave del JSON que los arreglan: el asistente pasa `false`. */
  readonly namesOptions?: boolean;
  readonly plan: BatchPlan & { readonly inputs: readonly BillingCommandInput[] };
  readonly runtime: BillingRuntime & { readonly config: Pick<ArcliConfig, 'emisor' | 'verificarFce'> };
}

/** Un comprobante listo para mostrar y, si corresponde, emitir. */
export interface BillingPreviewItem {
  /** Su lugar en el lote, desde 1. */
  readonly index: number;
  /** La entrada completada con lo que dijo ARCA: es la que se emite. */
  readonly input: BillingCommandInput;
  /** Los de `warnings` que puso `withSavedWarnings`, para cambiarlos si se edita el lote. */
  readonly savedWarnings?: readonly string[];
  readonly preview: BillingExecutionResult;
  readonly warnings: readonly string[];
}

/** Completa, valida y arma la vista previa de una entrada del plan: lo de cada item de `previewBilling`. */
function previewItemResolver(options: PreviewBillingOptions, service: BillingService) {
  const { associated, extraWarnings = [], runtime } = options;
  // Una consulta de cotizacion por moneda (y fecha) en todo el lote, no una por comprobante; solo en esta vista previa.
  const gateways = withQuotationsOncePerBatch(options.gateways);

  // El asociado de una nota se consulta aca, una vez: la vista previa ya muestra su fecha y el tope de la NC, y la
  // emision usa la entrada completada sin volver a consultar.
  return async (written: BillingCommandInput, index: number) => {
    const input = withVoucherType(written, runtime.config);
    const entry = await prepareBillingInput(service, input, gateways, runtime, {
      officialRate: options.officialRate,
      namesOptions: options.namesOptions,
    });
    const checked = await checkAssociatedInArca({
      facturaA: runtime.config.emisor.facturaA,
      gateway: gateways.history,
      input: entry.input,
      read: associated,
      runtime,
      salesPoints: gateways.salesPoints,
      service,
    });
    const registryWarnings = await checkFceCancellationInRegistry({
      gateway: gateways.fceRegistry,
      input: checked.input,
      runtime,
      service,
    });
    const warnings = [
      ...extraWarnings,
      ...(options.inputWarnings?.(input) ?? []),
      ...entry.warnings,
      ...checked.warnings,
      ...registryWarnings,
    ];

    // Armarla es validarla: una sola vez, con el mismo dia y con el indice del lote si falla.
    return { index, input: checked.input, preview: service.preview({ input: checked.input, runtime, warnings }) };
  };
}

type PreparedItem = Omit<BillingPreviewItem, 'savedWarnings' | 'warnings'>;

/** Con el lote ya validado, los avisos del regimen FCE de cada uno, en orden, y los de lo guardado. */
async function withBatchWarnings(
  options: PreviewBillingOptions,
  service: BillingService,
  prepared: readonly PreparedItem[],
): Promise<BillingPreviewItem[]> {
  const fceWarnings = options.runtime.config.verificarFce
    ? await resolveFceWarningsInOrder(
        service,
        prepared.map(({ input }) => input),
        options.gateways.fce,
      )
    : [];
  const items = prepared.map(({ preview, ...item }, position) =>
    withWarnings({ ...item, preview }, [...(preview.warnings ?? []), ...(fceWarnings[position] ?? [])]),
  );

  return withSavedWarnings(items, options.savedWarnings);
}

const withWarnings = (item: PreparedItem, warnings: readonly string[]): BillingPreviewItem => ({
  ...item,
  preview: { ...item.preview, warnings },
  warnings,
});

/**
 * Los avisos que salen de lo guardado, mirando todos juntos. Si se editó uno del lote se llama de nuevo, y saca los que
 * había.
 */
export async function withSavedWarnings(
  items: readonly BillingPreviewItem[],
  savedWarnings: SavedWarnings | undefined,
): Promise<BillingPreviewItem[]> {
  const found = await savedWarnings?.(items.map(({ index, preview }) => billingToIssue(preview, index)));

  return items.map(({ savedWarnings: previous = [], ...item }, position) => {
    const warnings = item.warnings.filter((warning) => !previous.includes(warning));
    const added = found?.[position] ?? [];

    return added.length > 0
      ? { ...withWarnings(item, [...warnings, ...added]), savedWarnings: added }
      : withWarnings(item, warnings);
  });
}

/**
 * La vista previa de A, B, C y FCE, de uno o de un lote: completa cada entrada, la valida, consulta el asociado de las
 * notas y, con el lote ya validado, el regimen FCE. Nunca emite. En un lote junta todos los errores en un
 * `BatchValidationError`; uno suelto falla con el suyo.
 */
export async function previewBilling(options: PreviewBillingOptions): Promise<BillingPreviewItem[]> {
  const service = new BillingService({ clock: options.clock });
  // En un lote, un fallo del padron o de la cotizacion sale con su indice, junto a los de validacion.
  const prepared = await prepareBatch({
    inputs: options.plan.inputs,
    plan: options.plan,
    resolve: previewItemResolver(options, service),
  });

  return withBatchWarnings(options, service, prepared);
}

/** Lo que dice `reviewBilling`: los que pasaron, con sus avisos, y los errores de los demás, con su índice. */
export interface BillingReview {
  readonly errors: readonly BatchItemError[];
  readonly items: readonly BillingPreviewItem[];
}

/**
 * La revisión de `--revisar`: lo mismo que `previewBilling`, sin cortar en los errores del comprobante. Cada comprobante, también uno
 * suelto, queda válido (con sus avisos, también los del régimen FCE) o con su error y su índice. Nunca emite.
 */
export async function reviewBilling(options: PreviewBillingOptions): Promise<BillingReview> {
  const service = new BillingService({ clock: options.clock });
  const { errors, resolved } = await settleBatch({
    inputs: options.plan.inputs,
    // Lo del entorno (WSAA, red, certificado, base local) corta la revisión con su error: no es del comprobante.
    onError: (_index, error) => {
      if (isEnvironmentError(error)) {
        throw error;
      }
    },
    plan: options.plan,
    resolve: previewItemResolver(options, service),
  });

  return { errors, items: await withBatchWarnings(options, service, resolved) };
}
