import {
  colorDistance,
  contrastRatio,
  ensureContrast,
  hexToRgb,
  nearestAnsi256,
  type Rgb,
} from '../../lib/color/color';
import type { Base16Theme } from '../../lib/themes/themes';

import { UI_THEME, type UiColorToken } from './theme';

/** Los colores que admite la terminal: 24 bits, 256 o los 16 de siempre. */
export type ColorDepth = 4 | 8 | 24;

/** Todo token de texto llega a esto contra el fondo del tema (WCAG AA). */
const MIN_TEXT_CONTRAST = 4.5;
/**
 * Por debajo de esta distancia, `testing` y `production` se ven parecidos.
 *
 * @internal Exportado para los tests.
 */
export const MIN_ENVIRONMENT_DISTANCE = 40;

/** Los de `arcli` para los dos entornos (208 y 117 de la paleta de 256), para un tema que los deje parecidos. */
const ARCLI_TESTING: Rgb = [255, 135, 0];
const ARCLI_PRODUCTION: Rgb = [135, 215, 255];

/**
 * Los 16 colores de la terminal ya siguen su propio tema y base16 los nombra igual (`base08` es el rojo): es lo que usa
 * `arcli`. Los que ahí son de 256 o de 24 bits bajan a uno de los 16.
 */
export const ANSI_16: Readonly<Record<UiColorToken, string>> = {
  ...UI_THEME.colors,
  caption: UI_THEME.colors.muted,
  code: '\u001B[35m',
  highlight: '\u001B[33m',
  logo: '\u001B[34m',
  production: '\u001B[36m',
  testing: '\u001B[33m',
};

/**
 * Un tema base16 convertido a los colores de cada token, con el contraste corregido contra su fondo (`base00`). `mark`
 * es un fondo (`base02`); el resto, texto.
 *
 * @internal Exportado para los tests.
 */
export function themeColors(theme: Base16Theme): Readonly<Record<UiColorToken, Rgb>> {
  const [base00, , base02, base03, base04, base05, , , base08, base09, base0A, base0B, base0C, base0D, base0E] =
    theme.palette;
  const background = hexToRgb(base00);
  const readable = (color: Rgb) => ensureContrast(color, background, MIN_TEXT_CONTRAST);
  const text = (hex: string) => readable(hexToRgb(hex));
  let testing = text(base09);
  let production = text(base0D);

  if (colorDistance(testing, production) < MIN_ENVIRONMENT_DISTANCE) {
    testing = readable(ARCLI_TESTING);
    production = readable(ARCLI_PRODUCTION);
  }

  return {
    caption: text(base05),
    code: text(base0E),
    danger: text(base08),
    debug: text(base0E),
    highlight: text(base0A),
    info: text(base0C),
    logo: text(base0D),
    mark: hexToRgb(base02),
    muted: text(base04),
    neutral: text(base05),
    production,
    subtle: text(base03),
    success: text(base0B),
    testing,
    warning: text(base0A),
  };
}

/** La secuencia ANSI de cada token de `theme` para una terminal de `depth` colores. */
export function themeSequences(theme: Base16Theme, depth: ColorDepth): Readonly<Record<UiColorToken, string>> {
  if (depth === 4) {
    return ANSI_16;
  }

  const background = hexToRgb(theme.palette[0]);
  // En 256, el más parecido que además se lea: redondear al más cercano puede bajar el contraste.
  const readable = (candidate: Rgb) => contrastRatio(candidate, background) >= MIN_TEXT_CONTRAST;
  const colors = themeColors(theme);
  const sequence = (token: UiColorToken): string => {
    const color = colors[token];
    const isMark = token === 'mark';
    const value = depth === 24 ? `2;${color.join(';')}` : `5;${nearestAnsi256(color, isMark ? undefined : readable)}`;

    return `\u001B[${isMark ? 48 : 38};${value}m`;
  };

  return {
    caption: sequence('caption'),
    code: sequence('code'),
    danger: sequence('danger'),
    debug: sequence('debug'),
    highlight: sequence('highlight'),
    info: sequence('info'),
    logo: sequence('logo'),
    mark: sequence('mark'),
    muted: sequence('muted'),
    neutral: sequence('neutral'),
    production: sequence('production'),
    subtle: sequence('subtle'),
    success: sequence('success'),
    testing: sequence('testing'),
    warning: sequence('warning'),
  };
}
