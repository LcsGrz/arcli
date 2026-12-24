import { actionChoice } from './action-choice';
import { chooseOne } from './prompts';

/** Lo que se acaba de escribir queda a la vista hasta que se pida volver: lo que sigue ocupa la pantalla. */
export async function waitBeforeLeaving(backLabel: string): Promise<void> {
  await chooseOne('¿Y ahora?', [actionChoice('back', backLabel, true)], true, { escapeValue: true, filter: false });
}
