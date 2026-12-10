import type { ReviewBatchOptions, ReviewBatchResultOptions } from '../../interactive/batch-review';

/**
 * La vista del lote sin teclado, para los tests del comando que no tratan de ella: sigue con todos, como Enter sin
 * sacar ninguno. No escribe nada, como la de verdad, que se borra al cerrarse (sus tests, en batch-review-prompt). Se
 * usa con `vi.mock('…/interactive/batch-review', async () => ({ reviewBatch: (await import('…/batch-review.fake')).keepWholeBatch }))`.
 */
export async function keepWholeBatch(options: ReviewBatchOptions): Promise<readonly number[]> {
  return options.items.map(({ index }) => index);
}

let resultListener: ((options: ReviewBatchResultOptions) => void) | undefined;

/** Quién se entera de lo que recibe la vista del resultado: la secuencia de emisión lo anota como un evento. */
export function onBatchResult(listener: ((options: ReviewBatchResultOptions) => void) | undefined): void {
  resultListener = listener;
}

/**
 * La vista del resultado del lote sin teclado: se cierra enseguida, como Enter. No escribe nada, como la de verdad, que
 * se borra al cerrarse (sus tests, en batch-review-prompt): queda en pantalla lo que el comando escribió arriba.
 */
export async function closeBatchResult(options?: ReviewBatchResultOptions): Promise<void> {
  if (options) {
    resultListener?.(options);
  }
}
