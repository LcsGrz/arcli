import { uiSymbol, usesAsciiBorders } from '../primitives/symbols';
import { fitToTerminal } from '../primitives/terminalWidth';
import { colorize, type UiTextColor, visibleWidth, wrapBalancedText } from '../primitives/text';
import { UI_THEME } from '../theme/theme';

/** Ancho de la barra de estado: el preset `wide`, o menos si la terminal es mas angosta. */
export function statusBarWidth(): number {
  return fitToTerminal(UI_THEME.widths.wide.min);
}

/** Un dato de la barra. */
export interface StatusBarSegment {
  readonly color?: UiTextColor;
  readonly text: string;
}

/** Como se separan los datos de un lado: con ` · ` o con un tramo de la misma linea de la barra (` ━ `). */
type StatusBarSeparator = 'dot' | 'rule';

/** Un aviso de una línea pegado debajo de la barra. */
interface StatusBarNote {
  readonly color?: UiTextColor;
  /** Lo que sigue al texto; va solo si entra en la misma línea. */
  readonly hint?: string;
  readonly text: string;
}

/** Alinea el aviso con el primer dato de la barra. */
const NOTE_INDENT = ' '.repeat(3);

export interface StatusBarOptions {
  readonly leftSeparator?: StatusBarSeparator;
  readonly note?: StatusBarNote;
  readonly rightSeparator?: StatusBarSeparator;
}

function renderSegments(segments: readonly StatusBarSegment[], separator: StatusBarSeparator, fill: string): string {
  return segments
    .map(({ color, text }) => (color ? colorize(text, color) : text))
    .join(colorize(` ${separator === 'rule' ? fill : uiSymbol('separator')} `, 'muted'));
}

function renderNote({ color, hint, text }: StatusBarNote): string {
  const width = statusBarWidth() - NOTE_INDENT.length;
  const whole = hint === undefined ? text : `${text} ${hint}`;

  return wrapBalancedText(visibleWidth(whole) <= width ? whole : text, width)
    .map((line) => `${NOTE_INDENT}${color ? colorize(line, color) : line}`)
    .join('\n');
}

/**
 * Barra de una linea con el contexto de la sesion, como la barra de estado de un editor:
 * `━━ izquierda · ... ━━━━━━━━━━━━ derecha ━ ... ━━`. No es una caja: no compite con los paneles de contenido.
 * Con `note`, un aviso debajo, para cuando una caja no deja lugar.
 */
export function statusBar(
  left: readonly StatusBarSegment[],
  right: readonly StatusBarSegment[] = [],
  options: StatusBarOptions = {},
): string {
  const fill = usesAsciiBorders() ? '=' : '━';
  const width = statusBarWidth();
  const leftText = ` ${renderSegments(left, options.leftSeparator ?? 'dot', fill)} `;
  const rightText = right.length > 0 ? ` ${renderSegments(right, options.rightSeparator ?? 'dot', fill)} ` : '';
  const line = (start: string, end: string): string =>
    [
      colorize(fill.repeat(2), 'muted'),
      start,
      colorize(fill.repeat(Math.max(2, width - (4 + visibleWidth(start) + visibleWidth(end)))), 'muted'),
      end,
      colorize(fill.repeat(2), 'muted'),
    ].join('');
  const fits = 4 + visibleWidth(leftText) + visibleWidth(rightText) + 2 <= width;

  // Sin lugar para los dos lados, una linea por lado: recortar podria esconder el entorno.
  const bar = fits ? line(leftText, rightText) : `${line(leftText, '')}\n${line(rightText, '')}`;

  return options.note ? `${bar}\n${renderNote(options.note)}` : bar;
}
