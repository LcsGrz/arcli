import { panelContentWidth, renderPanel } from '../primitives/renderPanel';
import { paintAndWrap, toneText, type UiTextColor, wrapBalancedText } from '../primitives/text';
import type { UiBorderType } from '../theme/theme';

/**
 * Un aviso de una o dos líneas, centrado. Si no entra en una, se parte en líneas parejas: centrada, una última con una
 * palabra suelta se lee mal.
 */
export function noticePanel(
  message: string,
  color: UiTextColor = 'info',
  borderType: UiBorderType = 'note',
  title?: string,
): string {
  return renderPanel({
    borderType,
    // Con comandos, pintado antes de partir: las lineas se emparejan con el ancho sin sus backticks.
    codeSpansApplied: true,
    content: paintAndWrap(
      message,
      (text) => toneText(text, color),
      (text) => wrapBalancedText(text, panelContentWidth('compact')),
    ).join('\n'),
    contentAlign: 'center',
    title,
    titleColor: color,
    width: 'compact',
  });
}
