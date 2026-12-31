import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { isArcaDown } from '../../lib/errors/connection-error';
import type { Clock } from '../../lib/time/clock';
import type { ArcliConfig } from '../config/config.schemas';
import type { UnsentVoucher } from '../pending/unsent';

import { BatchValidationError } from './billing.batch';
import type { BatchPlan } from './billing.batch-run';
import { needsPadronLookup } from './billing.padron';
import { unsentFromBilling } from './billing.pending';
import type { BillingCommandInput } from './billing.schemas';
import { billingVoucherKind, withVoucherType } from './billing.voucher-kind';

export interface UnsentBillingOptions {
  readonly clock: Clock;
  readonly loteId: string | undefined;
  readonly runtime: { readonly config: Pick<ArcliConfig, 'condicionVenta' | 'emisor'>; readonly pointOfSale?: number };
}

/** Los que se pueden guardar: a uno al que le falta algo que no depende de ARCA no hay cómo volver a usarlo. */
export function toUnsentBilling(
  items: ReadonlyArray<{
    readonly error: unknown;
    readonly index: number;
    readonly input: BillingCommandInput;
    /** El día (yyyymmdd) de su vista previa, si se confirmó: el de las fechas sin escribir. Sin ella, hoy. */
    readonly today?: string;
  }>,
  { clock, loteId, runtime }: UnsentBillingOptions,
): UnsentVoucher[] {
  const now = formatDateAsArcaDate(clock.now());

  return items.flatMap(({ error, index, input, today = now }) => {
    const voucherKind = billingVoucherKind(withVoucherType(input, runtime.config));

    if (!voucherKind) {
      return [];
    }

    try {
      const pending = unsentFromBilling({
        config: runtime.config,
        error,
        input,
        lote: loteId === undefined ? undefined : { id: loteId, orden: index },
        pointOfSale: runtime.pointOfSale,
        today,
        voucherKind,
      });

      return [{ index, pending, ...(input.email ? { withEmail: true } : {}) }];
    } catch {
      return [];
    }
  });
}

/**
 * Los que se pueden dejar pendientes si la vista previa falló con `error`: ninguno si no fue porque ARCA no contesta. La
 * vista previa no tiene con qué emitir, así que no se mandó nada. De un lote van los válidos: los que pasaron y los que
 * fallaron solo porque ARCA no contesta.
 */
export function unsentAfterBillingPreview(
  error: unknown,
  options: {
    readonly plan: BatchPlan & { readonly inputs: readonly BillingCommandInput[] };
    /** Si ese se iba a emitir. */
    readonly wasForEmission: (input: BillingCommandInput) => boolean;
  } & UnsentBillingOptions,
): UnsentVoucher[] {
  const { inputIndexes, inputs } = options.plan;
  const failures = new Map(
    error instanceof BatchValidationError ? error.errors.map((item) => [item.index, item.unanswered]) : [],
  );
  const cause = [...failures.values()].find((unanswered) => unanswered !== undefined) ?? error;

  if (!isArcaDown(cause)) {
    return [];
  }

  const items = inputs.flatMap((input, position) => {
    const index = inputIndexes[position];

    if (index === undefined || (failures.has(index) && failures.get(index) === undefined)) {
      return [];
    }

    // Si había que consultar el padrón, el IVA de la config vale solo si él no lo dice: se pregunta al volver a usarla.
    const ivaConditionSource = needsPadronLookup(input) ? 'missing' : input.ivaConditionSource;

    return options.wasForEmission(input)
      ? [{ error: failures.get(index) ?? cause, index, input: { ...input, ivaConditionSource } }]
      : [];
  });

  return toUnsentBilling(items, options);
}
