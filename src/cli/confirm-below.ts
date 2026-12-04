import { writeTerminalRaw } from '../ui';

import { confirm } from './interactive/prompts';

/**
 * Sí o no en un comando para algo que reemplaza o borra (`datos restaurar`, `clientes eliminar`): `above`, el panel que
 * dice qué va a pasar, con una sola línea en blanco antes de la pregunta (con `writeTerminalOutput` y el margen de la
 * pregunta quedaban tres), y el cursor en "No": un Enter de más no toca nada.
 */
export async function confirmBelow(
  above: string,
  message: string,
  yesLabel: string,
  noLabel: string,
): Promise<boolean> {
  writeTerminalRaw(`\n${above}\n`);

  return confirm(message, yesLabel, noLabel, undefined, { compactTop: true, defaultAnswer: false });
}
