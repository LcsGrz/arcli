import type { ConfigChange } from '../modules/config/config.service';
import { requireThemeName } from '../modules/config/theme-name';

import { withConfigService } from './config-service';
import { applyConfiguredTheme } from './theme';

/**
 * Guarda el tema elegido (`arcli temas usar` y el asistente) y pinta con él desde ya. Aparte de `theme.ts`, que corre en
 * cada arranque y no tiene que cargar el servicio de la config.
 */
export function saveTheme(value: string): ConfigChange & { readonly name: string } {
  const name = requireThemeName(value);
  const change = withConfigService((service) => service.repairValue('tema', name));

  applyConfiguredTheme();

  return { ...change, name };
}
