import type { BatchRows } from '../lib/text/batch-place';
import type { ArcliEnvironment } from '../modules/config/config.schemas';
import type { EmissionOutcome } from '../modules/emission/emission-outcome';
import type { RepeatedSale } from '../modules/pending/repeated-sale';
import { formatRepeatedSalesAsText, repeatedSalesQuestion } from '../modules/pending/repeated-sale.presenter';
import { noticePanel, writeTerminalOutput } from '../ui';

import { confirmBelow } from './confirm-below';
import { NOTHING_EMITTED_NOTICE } from './emission-texts';
import { isCutting } from './interruption';
import { isPromptCancellation } from './prompt-cancellation';

/*
 * Se iba a emitir una venta y una igual, que había quedado sin confirmar, ya está emitida: igual en los cinco lugares que
 * emiten. Con una persona se le pregunta si es otra; sin ella, sale el error de la emisión.
 */

/** Esc y Ctrl+C son "No". */
async function isAnotherSale(
  sales: readonly RepeatedSale[],
  options: Pick<RepeatedSalesOptions, 'environment' | 'isBatch' | 'rows'>,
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
  /** Vacía los pendientes viejos (`LocalPendings.cleanUp`), con todo lo emitido ya entregado. */
  readonly cleanUp: () => Promise<void>;
  readonly environment: ArcliEnvironment;
  readonly isBatch: boolean;
  /** En lugar de "No se emitió nada." (`EmissionContext.nothingEmitted`). */
  readonly nothingEmitted?: string;
  /** La fila de cada lugar, si vino de una planilla. */
  readonly rows?: BatchRows;
  /** Los avisos de la cola (`LocalPendings.writeNotices`), si se contesta que no: si no, salen con lo emitido. */
  readonly writeNotices: () => Promise<void>;
}

/** Una vuelta de la emisión. */
export interface RepeatedSalesRun {
  /** Si no se mandó nada porque ya salió y se va a preguntar: no hay nada que entregar. */
  readonly willAsk: (outcome: EmissionOutcome<{ readonly dryRun: boolean }>) => boolean;
  /** Para `emitBilling` y `emitExport`. */
  readonly seenSales: readonly string[];
}

/**
 * Corre la emisión (`emit`, entera, con sus señales y su spinner) y, si no se mandó nada porque ya salió, muestra cuál es y
 * pregunta. Con "Sí" la corre de nuevo; con "No" no se emite nada, y no es un error. La pregunta va afuera de la emisión
 * porque no hay nada enviado que proteger.
 *
 * Es el camino común de los cinco lugares que emiten: con algo emitido y entregado, vacía los pendientes viejos una vez
 * por corrida. Si la emisión falla no, porque su error todavía no se dijo; con un corte en curso, tampoco.
 */
export async function emitUnlessRepeated(
  { asks, cleanUp, nothingEmitted = NOTHING_EMITTED_NOTICE, writeNotices, ...options }: RepeatedSalesOptions,
  emit: (run: RepeatedSalesRun) => Promise<unknown>,
): Promise<void> {
  const seenSales: string[] = [];

  for (;;) {
    let hasSent = false;
    let repeated: readonly RepeatedSale[] = [];

    await emit({
      seenSales,
      willAsk(outcome) {
        hasSent = outcome.results.some(({ dryRun }) => !dryRun);
        repeated = asks && 'error' in outcome ? (outcome.repeated ?? []) : [];

        return repeated.length > 0;
      },
    });

    if (repeated.length === 0) {
      if (hasSent && !isCutting()) {
        await cleanUp();
      }

      return;
    }

    if (!(await isAnotherSale(repeated, options))) {
      writeTerminalOutput(noticePanel(nothingEmitted, 'muted'));
      await writeNotices();

      return;
    }

    seenSales.push(...repeated.map(({ pending }) => pending.id));
  }
}
