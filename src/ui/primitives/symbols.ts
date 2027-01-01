import { isEnvVarOn } from '../../lib/env-vars';
import { UI_THEME, type UiSymbolName } from '../theme/theme';

/** ARCLI_ASCII=1 cambia bordes y simbolos por ASCII puro, para terminales sin esos caracteres. */
export function usesAsciiBorders(): boolean {
  return isEnvVarOn(process.env.ARCLI_ASCII);
}

/** El simbolo del tema: nunca a mano en un presenter, para que ARCLI_ASCII=1 lo pueda cambiar. */
export function uiSymbol(name: UiSymbolName): string {
  const { ascii, unicode } = UI_THEME.symbols[name];

  return usesAsciiBorders() ? ascii : unicode;
}

/** Lo que va entre dos teclas en la ayuda de teclas, el mismo en todas las pantallas. */
export function keysHelpSeparator(): string {
  return ` ${uiSymbol('bullet')} `;
}

/**
 * Los iconos de un boton de accion: confirmar (`check`), dejar como esta (`cross`), editar (`edit`), ir a otro lado
 * (`arrow`), dejar un archivo (`download`), sumar algo (`add`), volver (`back`) y reintentar (`retry`).
 */
export type ActionIcon = 'add' | 'arrow' | 'back' | 'check' | 'cross' | 'download' | 'edit' | 'retry';

/**
 * El texto de un boton con su icono adelante, como "← Volver": `✓ Sí, emitir ahora`, `✕ No, dejarlo`. Con
 * ARCLI_ASCII=1, el respaldo ASCII (`v Sí, emitir ahora`). Solo para la opcion en la lista: la respuesta que queda
 * escrita va sin el icono (el `short` de la opcion).
 */
export function withIcon(icon: ActionIcon, text: string): string {
  return `${uiSymbol(icon)} ${text}`;
}
