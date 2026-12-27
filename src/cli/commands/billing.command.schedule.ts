import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { expected } from '../../lib/objects/expected';
import { scheduledFromBilling } from '../../modules/billing/billing.pending';
import type { BillingPreviewItem } from '../../modules/billing/billing.preview';
import { serializeBillingOutput } from '../../modules/billing/billing.serialize';
import { billingVoucherKind, withVoucherType } from '../../modules/billing/billing.voucher-kind';
import type { NewPending } from '../../modules/pending/pending-store';
import type { CliArcaRuntime } from '../arca-runtime';
import { scheduleVoucher } from '../schedule';

import { formatBillingOutputs } from './billing.command.output';
import type { Schedule } from './schedule-flag';

/** El programado de una vista previa de A, B, C, FCE o un recibo armada para el día en que sale (`day`, yyyymmdd). */
export function scheduledBillingPending(
  { input, preview }: BillingPreviewItem,
  {
    config,
    day,
    repeats,
  }: { readonly config: CliArcaRuntime['config']; readonly day: string; readonly repeats: boolean },
): NewPending {
  return scheduledFromBilling({
    config,
    input,
    repeats,
    request: preview.payload,
    today: day,
    voucherKind: expected(billingVoucherKind(withVoucherType(input, config)), 'el tipo del comprobante'),
  });
}

/** `--programar` en A, B, C, FCE y recibos, con su vista previa ya armada para ese día. */
export function scheduleBilling(
  item: BillingPreviewItem,
  options: {
    readonly asks: boolean;
    readonly raw: boolean;
    readonly runtime: CliArcaRuntime;
    readonly schedule: Schedule;
  },
): Promise<void> {
  const { asks, raw, runtime, schedule } = options;
  const { preview } = item;
  const { config, environment } = runtime;

  return scheduleVoucher({
    asks,
    pending: scheduledBillingPending(item, {
      config,
      day: formatDateAsArcaDate(schedule.clock.now()),
      repeats: schedule.repeats,
    }),
    preview: {
      json: () => serializeBillingOutput([preview], { raw }),
      text: () => formatBillingOutputs([preview], { environment, raw }),
      warnings: preview.warnings,
    },
    runtime,
  });
}
