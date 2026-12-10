import { uiSymbol } from '../primitives/symbols';
import { bold, colorize, type UiTextColor } from '../primitives/text';
import type { UiSymbolName } from '../theme/theme';

/**
 * Lo que pasó con un comprobante de un lote: salió bien, con avisos, con problemas, quedó sin emitir (en un lote que
 * mezcla vistas previas) o se sacó en la vista del lote.
 */
export type BatchOutcome = 'excluded' | 'ok' | 'pending' | 'problem' | 'warning';

/** El ícono y el color de cada estado: el ícono solo alcanza para distinguirlos sin color. */
const BATCH_OUTCOMES: Readonly<Record<BatchOutcome, { readonly color: UiTextColor; readonly symbol: UiSymbolName }>> = {
  excluded: { color: 'muted', symbol: 'batchSkipped' },
  ok: { color: 'success', symbol: 'batchOk' },
  pending: { color: 'muted', symbol: 'batchPending' },
  problem: { color: 'danger', symbol: 'batchProblem' },
  warning: { color: 'warning', symbol: 'batchWarning' },
};

/**
 * El ícono de un estado del lote, en su color: el mismo en el resumen del resultado y en las marcas del paginador. Con
 * `current`, el del comprobante que se está viendo: entre corchetes y en negrita, así se encuentra también sin color y
 * sigue diciendo cómo salió (`[✓]`, `[!]`).
 */
export function batchOutcomeMark(outcome: BatchOutcome, options: { readonly current?: boolean } = {}): string {
  const { color, symbol } = BATCH_OUTCOMES[outcome];
  const icon = uiSymbol(symbol);

  return options.current ? colorize(bold(`[${icon}]`), color) : colorize(icon, color);
}
