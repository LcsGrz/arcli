import { InputValidationError } from '../../lib/errors/app-error';
import { findBase16Theme, THEME_NAMES, type ThemeVariant } from '../../lib/themes/themes';

/** Cómo se dice que un tema es claro u oscuro; `arcli` no tiene paleta y sigue a la terminal. */
export const THEME_VARIANT_LABELS: Readonly<Record<ThemeVariant | 'terminal', string>> = {
  dark: 'oscuro',
  light: 'claro',
  terminal: 'según tu terminal',
};

/** El nombre de un tema de esta versión, sin importar mayúsculas; con uno desconocido, `INPUT_VALIDATION_ERROR`. */
export function requireThemeName(value: string): string {
  const name = value.trim().toLowerCase();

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
  const theme = findBase16Theme(name);

  if (!theme) {
    return undefined;
  }

  const other = theme.variant === 'light' ? 'oscura' : 'clara';

  return `\`${name}\` es un tema ${THEME_VARIANT_LABELS[theme.variant]}: en una terminal ${other} se lee mal, porque ARCLI no pinta el fondo.`;
}
