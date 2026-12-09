import { centerText, codeSpans, colorize, type UiTextColor, wrapPlainText } from './text';

export interface RenderSubtitleProps {
  readonly text: string;
  readonly textColor?: UiTextColor;
  readonly width: number;
}

export function renderSubtitle(props: RenderSubtitleProps): string[] {
  const color = props.textColor ?? 'muted';

  // Pintado antes de partir: el ancho se mide sin los backticks de los comandos.
  return wrapPlainText(codeSpans(colorize(props.text, color)), props.width).map((line) =>
    centerText(line, props.width),
  );
}
