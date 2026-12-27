import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { expected } from '../../lib/objects/expected';
import { scheduledFromBilling } from '../../modules/billing/billing.pending';
import type { BillingPreviewItem } from '../../modules/billing/billing.preview';
import { serializeBillingOutput } from '../../modules/billing/billing.serialize';
import { billingVoucherKind, withVoucherType } from '../../modules/billing/billing.voucher-kind';
import type { CliArcaRuntime } from '../arca-runtime';
import { scheduleVoucher } from '../schedule';

import { formatBillingOutputs } from './billing.command.output';
import type { Schedule } from './schedule-flag';

/** `--programar` en A, B, C, FCE y recibos, con su vista previa ya armada para ese día. */
export function scheduleBilling(
  { input, preview }: BillingPreviewItem,
  options: {
    readonly asks: boolean;
    readonly raw: boolean;
    readonly runtime: CliArcaRuntime;
    readonly schedule: Schedule;
  },
): Promise<void> {
  const { asks, raw, runtime, schedule } = options;
  const { config, environment } = runtime;

  return scheduleVoucher({
    asks,
    pending: scheduledFromBilling({
      config,
      input,
      repeats: schedule.repeats,
      request: preview.payload,
      today: formatDateAsArcaDate(schedule.clock.now()),
      voucherKind: expected(billingVoucherKind(withVoucherType(input, config)), 'el tipo del comprobante'),
    }),
    preview: {
      json: () => serializeBillingOutput([preview], { raw }),
      text: () => formatBillingOutputs([preview], { environment, raw }),
      warnings: preview.warnings,
    },
    runtime,
  });
}
