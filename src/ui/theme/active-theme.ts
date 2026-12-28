import { type Base16Theme, findBase16Theme } from '../../lib/themes/themes';

import { ANSI_16, type ColorDepth, themeSequences } from './base16';
import { UI_THEME, type UiColorToken } from './theme';

/** El tema elegido: sin paleta, los colores de siempre (`arcli`). */
let active: Base16Theme | undefined;
const cache = new Map<string, Readonly<Record<UiColorToken, string>>>();

/** Elige el tema de lo que se arme desde acá. `arcli`, sin nombre o uno desconocido: los colores de siempre. */
export function setActiveTheme(name: string | undefined): void {
  active = findBase16Theme(name);
}

/** Si hay un tema elegido distinto del de siempre. */
export function hasActiveTheme(): boolean {
  return active !== undefined;
}

/** Corre `render` (sincrónico) con otro tema, sin cambiar el elegido. */
export function withTheme<T>(name: string | undefined, render: () => T): T {
  const previous = active;

  setActiveTheme(name);

  try {
    return render();
  } finally {
    active = previous;
  }
}

/** La secuencia ANSI de `token` en el tema elegido. */
export function themeColor(token: UiColorToken, depth: () => ColorDepth): string {
  if (!active) {
    // Un comando y el texto que lo presenta se leen en cualquier terminal: en una de 16 colores no van con su secuencia
    // de 256.
    return (token === 'code' || token === 'caption') && depth() === 4 ? ANSI_16[token] : UI_THEME.colors[token];
  }

  const bits = depth();
  const key = `${active.name}:${bits}`;
  let colors = cache.get(key);

  if (!colors) {
    colors = themeSequences(active, bits);
    cache.set(key, colors);
  }

  return colors[token];
}
