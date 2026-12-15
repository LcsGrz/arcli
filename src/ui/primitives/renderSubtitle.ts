import { centerText, colorize, paintAndWrap, type UiTextColor, wrapPlainText } from './text';

export interface RenderSubtitleProps {
  readonly text: string;
  readonly textColor?: UiTextColor;
  readonly width: number;
}

export function renderSubtitle(props: RenderSubtitleProps): string[] {
  const color = props.textColor ?? 'muted';

  return paintAndWrap(
    props.text,
    (text) => colorize(text, color),
    (text) => wrapPlainText(text, props.width),
  ).map((line) => centerText(line, props.width));
}
