import { colorize, dropLiteralMarks, type OutputTarget } from './text';

/** Un texto con un dato marcado con `literal` (un aviso que tambien va al JSON) sale sin las marcas. */
function withoutLiteralMarks(_key: string, value: unknown): unknown {
  return typeof value === 'string' ? dropLiteralMarks(value) : value;
}

export function renderJson(value: unknown): string {
  return JSON.stringify(value, withoutLiteralMarks, 2);
}

export function highlightJsonValues(content: string, target: OutputTarget = 'stdout'): string {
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
