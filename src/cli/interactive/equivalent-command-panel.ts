import { commandPanel } from '../../ui';

/** El comando equivalente a lo que se armó en el asistente. */
export function equivalentCommandPanel(command: string): string {
  return commandPanel('Esto equivale a:', command);
}
