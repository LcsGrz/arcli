import { centerText, colorize, paintAndWrap, wrapBalancedText } from '../primitives/text';

/**
 * Las líneas de una leyenda, cada una partida al ancho en líneas parejas, atenuada y centrada en él. Un `''` deja una
 * línea en blanco. La de `listingPanel` y `withLegend`, y la de una lista del asistente (el selector de comprobantes),
 * así el corte y el centrado son uno solo.
 */
export function legendLines(legend: readonly string[], width: number): string[] {
  return legend.flatMap((item) =>
    item === ''
      ? ['']
      : paintAndWrap(
          item,
          (text) => colorize(text, 'muted'),
          (text) => wrapBalancedText(text, width),
        ).map((line) => centerText(line, width)),
  );
}
