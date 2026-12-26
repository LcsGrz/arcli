import { type BatchRows, rowOf } from '../../lib/text/batch-place';
import type { BillingPreviewItem } from '../../modules/billing/billing.preview';
import { emissionBanner } from '../../modules/emission/emission-banner';
import { writeTerminalOutput } from '../../ui';
import { formatBillingOutputs } from '../commands/billing.command.output';
import { isPromptCancellation } from '../prompt-cancellation';

import type { BatchReviewAnswer, BatchReviewItem } from './batch-review-prompt';
import { reviewBatchPanels, showBatchResultPanels } from './prompts';

export interface ReviewBatchOptions {
  /** El banner (testing y con qué CUIT) arriba de la vista. Por defecto sí; el asistente, al volver de editar, no lo repite. */
  readonly banner?: boolean;
  /** Solo en el asistente, al volver de editar: el lugar en el archivo del que se ve al abrir. */
  readonly current?: number;
  /** Solo en el asistente: `e` edita el que se ve. En el comando no se edita, solo se saca. */
  readonly editable?: boolean;
  readonly environment: 'produccion' | 'testing';
  /** Las vistas previas del lote, todas validas: una por lugar del archivo. */
  readonly items: readonly BillingPreviewItem[];
  /** Solo en el asistente, al volver de editar: el lugar en el archivo de los marcados. Por defecto, todos. */
  readonly kept?: readonly number[];
  readonly raw: boolean;
  /** La fila de cada lugar, si vino de una planilla. */
  readonly rows?: BatchRows;
}

/**
 * La vista del lote de `--cargar` en la terminal: cada comprobante con el mismo recuadro de la vista previa ("Factura C
 * · 3 de 7"), uno por vez, para sacar los que no se emiten. El banner va una sola vez arriba de la vista,
 * no en cada recuadro. Devuelve el lugar en el archivo (`index`, desde 1) de los que se emiten, o `false` con Esc; en
 * el asistente (`editable`), también `{ edit, kept }` para editar uno. Ctrl+C la corta con `ExitPromptError`, como a
 * cualquier pregunta.
 */
export async function reviewBatch(options: ReviewBatchOptions): Promise<BatchReviewAnswer> {
  const total = options.items.length;

  const banner = options.banner === false ? [] : emissionBanner(options.environment);

  if (banner.length > 0) {
    writeTerminalOutput(banner.join('\n\n'));
  }

  // Cada uno con dos pies: "SE EMITIRÁ" mientras está marcado y "NO SE EMITIRÁ" si se saca, que cambian con espacio.
  const panelOf = (item: BillingPreviewItem, previewFooter: string) =>
    formatBillingOutputs([item.preview], {
      banner: false,
      environment: options.environment,
      positions: [{ index: item.index, row: rowOf(item.index, options.rows), total }],
      previewFooter,
      raw: options.raw,
    });

  return reviewBatchPanels(
    options.items.map((item) => ({
      index: item.index,
      panel: panelOf(item, 'SE EMITIRÁ'),
      skippedPanel: panelOf(item, 'NO SE EMITIRÁ'),
    })),
    { current: options.current, editable: options.editable, kept: options.kept, sheetRows: options.rows },
  );
}

export interface ReviewBatchResultOptions {
  /**
   * Un item por comprobante procesado, en el orden del lote: su recuadro con lo de debajo, si tuvo problemas y si tiene
   * avisos.
   */
  readonly items: readonly BatchReviewItem[];
  /** El resumen que quien llama escribió arriba de la vista. */
  readonly summary: string;
}

/**
 * El resultado de un lote en la terminal, con la misma vista: un comprobante por vez, y la tira marca los que tuvieron
 * problemas. Quien llama ya escribio arriba el resumen (y el banner de testing). Enter o Esc la cierran sin dejar los
 * recuadros; Ctrl+C también: ya no hay nada que cortar. Si alguno fue más alto que la terminal, el resumen quedó arriba
 * de todo lo que se recorrió: al cerrar se vuelve a escribir.
 */
export async function reviewBatchResult(options: ReviewBatchResultOptions): Promise<void> {
  let tall = false;

  try {
    await showBatchResultPanels(options.items, () => {
      tall = true;
    });
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }
  }

  if (tall) {
    writeTerminalOutput(options.summary);
  }
}
