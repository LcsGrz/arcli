// Los avisos de `bun run dev` en una caja, con el aspecto de `attentionPanel` y `errorPanel` de src/ui. El wrapper corre
// antes de tsx y no puede importar esos paneles (son TypeScript), así que arma uno mínimo con boxen, el mismo que usa
// `renderPanel`. Los bordes, colores, márgenes y ancho son copia de `UI_THEME` (src/ui/theme/theme.ts):
// scripts/dev/__tests__/aviso.test.mjs controla que sigan iguales.
import boxen from 'boxen';

/** Bordes de `UI_THEME.borderStyles` (`attention` y `error`) y `UI_THEME.asciiBorderStyle` para ARCLI_ASCII=1. */
export const BORDERS = {
  ascii: {
    bottom: '-',
    bottomLeft: '+',
    bottomRight: '+',
    left: '|',
    right: '|',
    top: '-',
    topLeft: '+',
    topRight: '+',
  },
  attention: {
    bottom: '─',
    bottomLeft: '╰',
    bottomRight: '╯',
    left: '╏',
    right: '│',
    top: '─',
    topLeft: '╭',
    topRight: '╮',
  },
  error: {
    bottom: '─',
    bottomLeft: '╰',
    bottomRight: '╯',
    left: '┃',
    right: '│',
    top: '─',
    topLeft: '╭',
    topRight: '╮',
  },
};

/** `UI_THEME.colors.warning` y `danger`. */
export const COLORS = { danger: '\u001B[31m', warning: '\u001B[33m' };
/** `UI_THEME.spacing.panelPadding`. */
export const PADDING = { bottom: 1, left: 2, right: 2, top: 1 };
/** El ancho de los paneles `wide` (`CONTENT_WIDTH`) y el mínimo de `renderPanel` en una terminal angosta. */
export const WIDTH = { max: 92, min: 24 };

/** Como `shouldUseColor` de src/ui: NO_COLOR apaga, FORCE_COLOR decide, TERM=dumb apaga y si no, solo con terminal. */
export function usesColor(env, stream) {
  if (env.NO_COLOR) return false;

  const force = env.FORCE_COLOR;
  if (force !== undefined && force !== '') return force !== '0' && force.toLowerCase() !== 'false';
  if (env.TERM === 'dumb') return false;

  return stream.isTTY === true;
}

/** Como `usesAsciiBorders` de src/ui. */
export function usesAscii(env) {
  const value = env.ARCLI_ASCII?.trim().toLowerCase();

  return value === '1' || value === 'true' || value === 'si';
}

/**
 * Un aviso en caja: `warning` con el borde de `attentionPanel` y `danger` con el de `errorPanel`. Solo el título va en
 * color (y en negrita), como en los paneles del CLI; sin color, la caja dice lo mismo.
 */
export function renderNotice({ ascii = false, color = false, columns, lines, title, tone }) {
  const heading = title.toUpperCase();
  const width = columns ? Math.min(WIDTH.max, Math.max(WIDTH.min, columns)) : WIDTH.max;

  return boxen(lines.join('\n'), {
    borderStyle: ascii ? BORDERS.ascii : BORDERS[tone === 'danger' ? 'error' : 'attention'],
    padding: PADDING,
    title: color ? `${COLORS[tone]}\u001B[1m${heading}\u001B[22m\u001B[39m` : heading,
    titleAlignment: 'center',
    width,
  });
}

/** Escribe el aviso en stderr, con color y ancho según esa salida y el entorno. */
export function writeNotice(notice, { env = process.env, stream = process.stderr } = {}) {
  const box = renderNotice({
    ...notice,
    ascii: usesAscii(env),
    color: usesColor(env, stream),
    columns: stream.columns,
  });

  stream.write(`${box}\n`);
}
