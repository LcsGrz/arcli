import { EXPORT_VOUCHER_KIND, type ExportVoucherKind } from '../../modules/catalog/export-kinds';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { initialVoucherKind } from '../../modules/interactive/choices';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../ui';

import { type Choice, chooseStep } from './prompts';

interface VoucherKindQuestion {
  readonly message: string;
  /** Se piden cada vez que se vuelve al selector. */
  readonly choices: () => Array<Choice<ExportVoucherKind | VoucherKindDefinition>>;
  /** Lo elegido antes, si se vuelve a esta pregunta. */
  readonly previous: ExportVoucherKind | VoucherKindDefinition | undefined;
  /** Por que no se puede seguir con ese comprobante: se avisa y se elige otro. */
  readonly problem?: (voucherKind: VoucherKindDefinition) => string | undefined;
  /** El asistente de la E, que corre adentro de esta pregunta; BACK vuelve a ella. */
  readonly runExport: () => Promise<unknown>;
}

/**
 * La pregunta del comprobante de "Emitir factura", "Emitir recibo" y "Repetir". Con la E, su asistente corre adentro:
 * volver desde su primer paso vuelve a este selector, con la E marcada.
 */
export async function voucherKindStep({
  choices,
  message,
  previous,
  problem,
  runExport,
}: VoucherKindQuestion): Promise<Back | { exported: true } | { voucherKind: VoucherKindDefinition }> {
  let picked = previous;

  for (;;) {
    const options = choices();
    const voucherKind: Back | ExportVoucherKind | VoucherKindDefinition = await chooseStep<
      ExportVoucherKind | VoucherKindDefinition
    >(message, options, picked ?? initialVoucherKind(options), undefined, { filter: true });

    if (voucherKind === BACK) {
      return BACK;
    }

    if (voucherKind !== EXPORT_VOUCHER_KIND) {
      const reason = problem?.(voucherKind as VoucherKindDefinition);

      if (!reason) {
        return { voucherKind: voucherKind as VoucherKindDefinition };
      }

      writeTerminalOutput(noticePanel(reason, 'warning'));
    } else if ((await runExport()) !== BACK) {
      return { exported: true };
    }

    picked = voucherKind;
  }
}
