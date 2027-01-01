import { type ActionIcon, withIcon } from '../../ui';

import type { Choice } from './prompts';

/*
 * Aparte de prompts.ts para que los tests que reemplazan las preguntas (el guion del asistente) sigan armando las
 * opciones de verdad.
 */

/**
 * Un boton de accion con su icono adelante, como "← Volver": `✓` confirma, termina o sigue (tambien lo que borra o
 * reemplaza), `✕` es el "No" que deja como esta o vuelve, `✎` edita o pide otro dato, `→` lleva a otro lado, `↓` deja
 * un archivo, `+` suma algo y `↻` vuelve a intentar. Todo
 * boton lleva uno (ver docs/design-system.md, "Botones de acción"). La respuesta que queda escrita ("✔ ¿Emitimos? Sí, emitir ahora") va sin
 * el icono.
 */
export function actionChoice<T>(
  icon: ActionIcon,
  text: string,
  value: T,
  extra: Pick<Choice<T>, 'description' | 'disabled'> = {},
): Choice<T> {
  return { ...extra, name: withIcon(icon, text), short: text, value };
}
