import { uiSymbol, usesAsciiBorders } from '../primitives/symbols';
import { bold, colorize, shouldUseColor, type UiTextColor } from '../primitives/text';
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

/** Los estados que en el paginador, con color, son un punto de su color: el resto ya tiene forma de punto (`◌`, `○`). */
const DOT_OUTCOMES: ReadonlySet<BatchOutcome> = new Set(['ok', 'problem', 'warning']);

/** Cómo se dibuja la marca: `current` es el comprobante que se está viendo; `dot`, la del paginador. */
export interface BatchOutcomeMarkOptions {
  readonly current?: boolean;
  readonly dot?: boolean;
}

/**
 * El ícono de un estado del lote, en su color, como va adelante de cada línea del resumen. Con `dot` (el paginador del
 * resultado), un punto de ese color (`●`, el actual `◉` en negrita), que se distingue por el color; sin color o con
 * ARCLI_ASCII=1, el ícono, que se distingue solo. Con `current`, el ícono va entre corchetes y en negrita, así se
 * encuentra también sin color y sigue diciendo cómo salió (`[✓]`, `[!]`).
 */
export function batchOutcomeMark(outcome: BatchOutcome, options: BatchOutcomeMarkOptions = {}): string {
  const { color, symbol } = BATCH_OUTCOMES[outcome];

  if (options.dot && DOT_OUTCOMES.has(outcome) && shouldUseColor() && !usesAsciiBorders()) {
    return options.current ? colorize(bold(uiSymbol('batchCurrent')), color) : colorize(uiSymbol('batchKept'), color);
  }

  const icon = uiSymbol(symbol);

  return options.current ? colorize(bold(`[${icon}]`), color) : colorize(icon, color);
}
