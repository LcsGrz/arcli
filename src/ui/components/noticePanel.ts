import { panelContentWidth, renderPanel } from '../primitives/renderPanel';
import { toneText, type UiTextColor, wrapBalancedText } from '../primitives/text';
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
    content: toneText(wrapBalancedText(message, panelContentWidth('compact')).join('\n'), color),
    contentAlign: 'center',
    title,
    titleColor: color,
    width: 'compact',
  });
}
