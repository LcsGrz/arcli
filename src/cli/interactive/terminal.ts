/** Oculta el cursor de la terminal mientras se muestra la lista; @inquirer lo vuelve a mostrar al cerrarla. */
export const CURSOR_HIDE = '\u001B[?25l';

/** Una tecla de la ayuda y su accion, como las arma @inquirer: `['↑↓', 'navigate']`. */
export type HelpKey = [key: string, action: string];

const DEFAULT_ROWS = 24;

/** Alto de la terminal; sin alto conocido (un pipe, los tests), el de una terminal comun. */
export function terminalRows(): number {
  return process.stdout.rows || DEFAULT_ROWS;
}
