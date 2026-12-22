import type { EmissionOutcome } from '../modules/billing/billing.batch-run';
import type { ArcliEnvironment } from '../modules/config/config.schemas';
import type { RepeatedSale } from '../modules/pending/repeated-sale';
import { formatRepeatedSalesAsText, repeatedSalesQuestion } from '../modules/pending/repeated-sale.presenter';
import { noticePanel, writeTerminalOutput } from '../ui';

import { confirmBelow } from './confirm-below';
import { NOTHING_EMITTED_NOTICE } from './emission-texts';
import { isPromptCancellation } from './prompt-cancellation';

/*
 * Se iba a emitir una venta y una igual, que había quedado sin confirmar, ya está emitida: igual en los cinco lugares que
 * emiten. Con una persona se le pregunta si es otra; sin ella, sale el error de la emisión.
 */

/** Esc y Ctrl+C son "No". */
async function isAnotherSale(
  sales: readonly RepeatedSale[],
  options: Pick<RepeatedSalesOptions, 'environment' | 'isBatch'>,
): Promise<boolean> {
  const { message, no, yes } = repeatedSalesQuestion(sales.length);

  try {
    return await confirmBelow(formatRepeatedSalesAsText(sales, options), message, yes, no);
  } catch (error) {
    if (isPromptCancellation(error)) {
      return false;
    }

    throw error;
  }
}

export interface RepeatedSalesOptions {
  /** Hay una persona que confirmó esta emisión: con `--emitir`, `--json` o sin terminal, no. */
  readonly asks: boolean;
  readonly environment: ArcliEnvironment;
  readonly isBatch: boolean;
  /** Los avisos de la cola (`LocalPendings.writeNotices`), si se contesta que no: si no, salen con lo emitido. */
  readonly writeNotices: () => Promise<void>;
}

/** Una vuelta de la emisión. */
export interface RepeatedSalesRun {
  /** Si no se mandó nada porque ya salió y se va a preguntar: no hay nada que entregar. */
  readonly willAsk: (outcome: EmissionOutcome<unknown>) => boolean;
  /** Para `emitBilling` y `emitExport`. */
  readonly seenSales: readonly string[];
}

/**
 * Corre la emisión (`emit`, entera, con sus señales y su spinner) y, si no se mandó nada porque ya salió, muestra cuál es y
 * pregunta. Con "Sí" la corre de nuevo; con "No" no se emite nada, y no es un error. La pregunta va afuera de la emisión
 * porque no hay nada enviado que proteger.
 */
export async function emitUnlessRepeated(
  { asks, writeNotices, ...options }: RepeatedSalesOptions,
  emit: (run: RepeatedSalesRun) => Promise<unknown>,
): Promise<void> {
  const seenSales: string[] = [];

  for (;;) {
    let repeated: readonly RepeatedSale[] = [];

    await emit({
      seenSales,
      willAsk(outcome) {
        repeated = asks && 'error' in outcome ? (outcome.repeated ?? []) : [];

        return repeated.length > 0;
      },
    });

    if (repeated.length === 0) {
      return;
    }

    if (!(await isAnotherSale(repeated, options))) {
      writeTerminalOutput(noticePanel(NOTHING_EMITTED_NOTICE, 'muted'));
      await writeNotices();

      return;
    }

    seenSales.push(...repeated.map(({ pending }) => pending.id));
  }
}
