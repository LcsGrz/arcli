import { writeTerminalOutput } from '../../../ui';
import type { ReviewBatchOptions } from '../../interactive/batch-review';
import { formatBillingOutputs } from '../billing.command.output';

/**
 * La vista del lote sin teclado, para los tests del comando que no tratan de ella: muestra cada vista previa (lo que se
 * recorre con ←/→) y sigue con todos, como Enter sin sacar ninguno. Se usa con
 * `vi.mock('…/interactive/batch-review', async () => ({ reviewBatch: (await import('…/batch-review.fake')).keepWholeBatch }))`.
 */
export async function keepWholeBatch(options: ReviewBatchOptions): Promise<readonly number[]> {
  writeTerminalOutput(
    formatBillingOutputs(
      options.items.map(({ preview }) => preview),
      { batch: true, environment: options.environment, raw: options.raw },
    ),
  );

  return options.items.map(({ index }) => index);
}
