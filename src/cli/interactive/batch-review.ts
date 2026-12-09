import type { BillingPreviewItem } from '../../modules/billing/billing.preview';
import { formatBillingOutputs } from '../commands/billing.command.output';

import { reviewBatchPanels } from './prompts';

export interface ReviewBatchOptions {
  readonly environment: 'produccion' | 'testing';
  /** Las vistas previas del lote, todas validas: una por lugar del archivo. */
  readonly items: readonly BillingPreviewItem[];
  readonly raw: boolean;
}

/**
 * La vista del lote de `--cargar` en la terminal: cada comprobante con el mismo recuadro de la vista previa ("Factura C
 * · 3 de 7"), uno por vez, para sacar los que no se emiten. Devuelve el lugar en el archivo (`index`, desde 1) de los
 * que se emiten, o `false` con Esc. Ctrl+C la corta con `ExitPromptError`, como a cualquier pregunta.
 */
export async function reviewBatch(options: ReviewBatchOptions): Promise<readonly number[] | false> {
  const total = options.items.length;

  return reviewBatchPanels(
    options.items.map((item) => ({
      index: item.index,
      panel: formatBillingOutputs([item.preview], {
        environment: options.environment,
        positions: [{ index: item.index, total }],
        raw: options.raw,
      }),
    })),
  );
}
