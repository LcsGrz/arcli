import { uiSymbol } from '../primitives/symbols';
import type { UiSymbolName } from '../theme/theme';

/** Hacia dónde está lo que no se ve. */
export type MoreHintDirection = 'above' | 'below' | 'left' | 'right';

export interface MoreHintOptions {
  /**
   * De qué lado del texto va la flecha. Por defecto, adelante, salvo `right`, que la lleva al final para apuntar hacia
   * afuera: `← 12`, `25 →`, `↑ 3 más`, `↓ 12 más`.
   */
  readonly arrowAt?: 'end' | 'start';
  /** Cuántos quedan afuera de ese lado; sin cantidad, solo la flecha y el texto. */
  readonly hidden?: number;
  /** Lo que se dice de lo que queda afuera, después de la cantidad: `más`, `cuota mensual`. */
  readonly text?: string;
}

const ARROWS: Readonly<Record<MoreHintDirection, UiSymbolName>> = {
  above: 'moreAbove',
  below: 'moreBelow',
  left: 'moreLeft',
  right: 'moreRight',
};

/**
 * El aviso de que hay más de un lado de lo que se ve: la flecha de esa dirección (`↑ ↓ ← →`; `^ v < >` con
 * `ARCLI_ASCII=1`), la cantidad que queda afuera y un texto, todo opcional salvo la flecha. Es el único lugar que arma
 * estos avisos: lo usan el paginador (`← 12`, `25 →`), las listas que se desplazan (`↑ 3 más`) y los bloques y columnas
 * del monotributo (`1/2  cuota mensual →`).
 *
 * Va sin color: atenuado (`muted`) por quien lo pone, solo o dentro de una línea ya atenuada.
 */
export function moreHint(direction: MoreHintDirection, options: MoreHintOptions = {}): string {
  const arrow = uiSymbol(ARROWS[direction]);
  const label = [options.hidden === undefined ? '' : String(options.hidden), options.text ?? '']
    .filter((part) => part !== '')
    .join(' ');
  const arrowAt = options.arrowAt ?? (direction === 'right' ? 'end' : 'start');

  if (label === '') {
    return arrow;
  }

  return arrowAt === 'end' ? `${label} ${arrow}` : `${arrow} ${label}`;
}
