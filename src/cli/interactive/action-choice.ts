import { type ActionIcon, withIcon } from '../../ui';

import type { Choice } from './prompts';

/*
 * Aparte de prompts.ts para que los tests que reemplazan las preguntas (el guion del asistente) sigan armando las
 * opciones de verdad.
 */

/**
 * Un boton de accion con su icono adelante, como "← Volver" (UI-49): `✓` confirma (tambien lo que borra o reemplaza),
 * `✕` deja como esta y `✎` edita. La respuesta que queda escrita ("✔ ¿Emitimos? Sí, emitir ahora") va sin el icono.
 * Solo lo lleva el boton que hace algo o termina el paso y su "No" que deja todo como esta: lo que abre otra pantalla,
 * sigue con otra pregunta, vuelve o responde un dato va sin icono (ver docs/design-system.md, "Botones de acción").
 */
export function actionChoice<T>(
  icon: ActionIcon,
  text: string,
  value: T,
  extra: Pick<Choice<T>, 'description' | 'disabled'> = {},
): Choice<T> {
  return { ...extra, name: withIcon(icon, text), short: text, value };
}
