import { InputValidationError } from '../../lib/errors/app-error';
import { findBase16Theme, THEME_NAMES, type ThemeVariant } from '../../lib/themes/themes';

/** Para qué fondo es un tema (`fondo` del `--json`); `arcli` no tiene paleta y sigue a la terminal. */
export type ThemeBackground = 'claro' | 'oscuro' | 'terminal';

const BACKGROUNDS: Readonly<Record<ThemeVariant, ThemeBackground>> = { dark: 'oscuro', light: 'claro' };

export function themeBackground(name: string): ThemeBackground {
  const theme = findBase16Theme(name);

  return theme ? BACKGROUNDS[theme.variant] : 'terminal';
}

/**
 * El nombre como se compara: sin espacios ni mayúsculas. Lo que no es texto (un número escrito a mano en la config)
 * queda como un nombre que no existe: no puede impedir que se use ARCLI.
 */
export function normalizeThemeName(value: string): string;
export function normalizeThemeName(value: unknown): string | undefined;
export function normalizeThemeName(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  return (typeof value === 'string' ? value : JSON.stringify(value)).trim().toLowerCase();
}

/** El nombre de un tema de esta versión, sin importar mayúsculas; con uno desconocido, `INPUT_VALIDATION_ERROR`. */
export function requireThemeName(value: string): string {
  const name = normalizeThemeName(value);

  if (!THEME_NAMES.includes(name)) {
    throw new InputValidationError(
      `El tema "${value}" no existe. Disponibles: ${THEME_NAMES.join(', ')}.`,
      { disponibles: THEME_NAMES },
      'Miralos con `arcli temas`.',
    );
  }

  return name;
}

/** ARCLI no pinta el fondo: un tema claro en una terminal oscura se lee mal, y al revés. */
export function themeBackgroundWarning(name: string): string | undefined {
  const background = themeBackground(name);

  if (background === 'terminal') {
    return undefined;
  }

  const other = background === 'claro' ? 'oscura' : 'clara';

  return `\`${name}\` es un tema ${background}: en una terminal ${other} se lee mal, porque ARCLI no pinta el fondo.`;
}
