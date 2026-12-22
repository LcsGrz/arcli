import { type LeavePendingOptions, offerToLeavePending, withoutRetry } from '../leave-pending';
import { ReportedError } from '../reported-error';

import { showAssistantError } from './show-assistant-error';

/**
 * Un flujo que falló con `error`: con algo para dejar pendiente, lo muestra, pregunta y dice si se dijo que sí. Sin nada,
 * `undefined`, y no muestra nada.
 */
export async function showErrorAndOffer(error: unknown, options: LeavePendingOptions): Promise<boolean | undefined> {
  if (options.unsent.length === 0) {
    return undefined;
  }

  await showAssistantError(withoutRetry(error));

  return offerToLeavePending(error, options);
}

/** Lo mismo, y vuelve al menú: con el error, que muestra el menú, o con uno que ya se mostró. */
export async function failOfferingPending(error: unknown, options: LeavePendingOptions): Promise<never> {
  throw (await showErrorAndOffer(error, options)) === undefined ? error : new ReportedError(error);
}
