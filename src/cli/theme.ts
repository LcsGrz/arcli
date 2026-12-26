import { DEFAULT_THEME, THEME_NAMES } from '../lib/themes/themes';
import { configFilePath } from '../modules/config/config-store';
import { normalizeThemeName } from '../modules/config/theme-name';
import { readJsonFile } from '../services/files/read-json-file';
import { setActiveTheme } from '../ui/theme';

import { dataDirectory } from './data-directory';

/** El `tema` guardado, leyendo el archivo tal cual: no lo crea, no lo completa y no falla. */
function savedThemeName(): string | undefined {
  try {
    const { tema } = readJsonFile<{ tema?: unknown }>(configFilePath(dataDirectory()));

    return normalizeThemeName(tema);
  } catch {
    // Sin config, o rota: los colores de siempre; el error de la config lo dice el comando que la usa.
    return undefined;
  }
}

/** El tema en uso: el guardado, o `arcli` si no hay o esta versión no lo conoce. */
export function currentThemeName(): string {
  const name = savedThemeName();

  return name !== undefined && THEME_NAMES.includes(name) ? name : DEFAULT_THEME;
}

/** Pinta con el tema de la config. Corre al arrancar y después de cambiarlo. */
export function applyConfiguredTheme(): void {
  setActiveTheme(savedThemeName());
}
