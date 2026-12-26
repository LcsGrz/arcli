import { issuerFlagReplacer } from '../../lib/shell/issuer-flag';
import { withTheme } from '../theme/active-theme';

import { colorize, type OutputTarget } from './text';

export function renderJson(value: unknown): string {
  return JSON.stringify(value, issuerFlagReplacer, 2);
}

/** El JSON no cambia con el tema elegido: sus colores son siempre los mismos. */
export function highlightJsonValues(content: string, target: OutputTarget = 'stdout'): string {
  return withTheme(undefined, () => highlight(content, target));
}

function highlight(content: string, target: OutputTarget): string {
  return content.replace(
    /("(\\u[\da-fA-F]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
    (token) => {
      if (token.startsWith('"') && token.endsWith(':')) {
        return token;
      }

      if (token.startsWith('"')) {
        return colorize(token, 'success', target);
      }

      return colorize(token, 'warning', target);
    },
  );
}
