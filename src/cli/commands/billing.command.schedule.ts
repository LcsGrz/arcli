import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { expected } from '../../lib/objects/expected';
import { scheduledFromBilling } from '../../modules/billing/billing.pending';
import type { BillingPreviewItem } from '../../modules/billing/billing.preview';
import { serializeBillingOutput } from '../../modules/billing/billing.serialize';
import { billingVoucherKind, withVoucherType } from '../../modules/billing/billing.voucher-kind';
import type { NewPending, QueuedPending } from '../../modules/pending/pending-store';
import { serializeScheduleQuestion } from '../../modules/pending/scheduled.presenter';
import { runsAlone } from '../../modules/scheduled-task/scheduled-task';
import { writeTerminalJson } from '../../ui';
import type { CliArcaRuntime } from '../arca-runtime';
import { certificateNotices, scheduleVoucher } from '../schedule';
import { currentScheduledTask } from '../scheduled-task';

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
): QueuedPending {
  return scheduledFromBilling({
    config,
    input,
    repeats,
    request: preview.payload,
    today: day,
    voucherKind: expected(billingVoucherKind(withVoucherType(input, config)), 'el tipo del comprobante'),
  });
}

interface ScheduleOptions {
  readonly runtime: CliArcaRuntime;
  readonly schedule: Schedule;
}

/** Con el día y la repetición de los flags. */
const scheduledFromFlags = (item: BillingPreviewItem, { runtime: { config }, schedule }: ScheduleOptions): NewPending =>
  scheduledBillingPending(item, {
    config,
    day: formatDateAsArcaDate(schedule.clock.now()),
    repeats: schedule.repeats,
  });

/** Lo que se va a confirmar en el cuadro de `arcli mcp`, siempre en JSON. No guarda nada. */
export function showScheduledBilling(item: BillingPreviewItem, options: ScheduleOptions): void {
  const { preview } = item;
  const pending = scheduledFromFlags(item, options);

  writeTerminalJson({
    ...serializeScheduleQuestion(pending, runsAlone(currentScheduledTask().status())),
    vistaPrevia: serializeBillingOutput([preview], {}),
    avisos: [...certificateNotices(options.runtime.environment, pending), ...(preview.warnings ?? [])],
  });
}

/** `--programar` en A, B, C, FCE y recibos, con su vista previa ya armada para ese día. */
export function scheduleBilling(
  item: BillingPreviewItem,
  options: ScheduleOptions & { readonly asks: boolean; readonly raw: boolean },
): Promise<void> {
  const { preview } = item;
  const { asks, raw, runtime } = options;
  const { environment } = runtime;

  return scheduleVoucher({
    asks,
    pending: scheduledFromFlags(item, options),
    preview: {
      json: () => serializeBillingOutput([preview], { raw }),
      text: () => formatBillingOutputs([preview], { environment, raw }),
      warnings: preview.warnings,
    },
    runtime,
  });
}
