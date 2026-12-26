import { uiSymbol } from '../primitives/symbols';
import { colorize, shouldUseColor, type UiTextColor } from '../primitives/text';
import { withTheme } from '../theme/active-theme';

/** Los colores que distinguen un tema de otro, en este orden. */
const SWATCH_TOKENS: readonly UiTextColor[] = [
  'success',
  'danger',
  'warning',
  'info',
  'code',
  'testing',
  'production',
  'muted',
];

/** La muestra de un tema: un cuadrado por color. Sin color no dice nada, así que va vacía. */
export function themeSwatch(theme: string): string {
  if (!shouldUseColor()) {
    return '';
  }

  return withTheme(theme, () => SWATCH_TOKENS.map((token) => colorize(uiSymbol('swatch'), token)).join(''));
}
