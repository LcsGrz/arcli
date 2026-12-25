/** Oculta el cursor de la terminal mientras se muestra la lista; @inquirer lo vuelve a mostrar al cerrarla. */
export const CURSOR_HIDE = '\u001B[?25l';

/** Una tecla de la ayuda y su accion, como las arma @inquirer: `['↑↓', 'navigate']`. */
export type HelpKey = [key: string, action: string];

const DEFAULT_ROWS = 24;

/** Alto de la terminal; sin alto conocido (un pipe, los tests), el de una terminal comun. */
export function terminalRows(): number {
  return process.stdout.rows || DEFAULT_ROWS;
}

/** Lo que se usa del readline de una pregunta: su salida, muda salvo mientras se dibuja. */
interface PromptReadline {
  readonly output: { mute(): void; unmute(): void; write(text: string): unknown };
}

/**
 * Manda al historial todo lo que se ve, con un salto de línea por cada línea de la terminal: la pantalla queda en blanco
 * y nada se borra (`ESC[3J` se llevaría también lo que había antes de ARCLI). Hace falta antes de redibujar algo más
 * alto que la terminal, porque @inquirer solo puede borrar lo que se ve. El cursor tiene que estar en la última línea.
 */
export function scrollIntoHistory({ output }: PromptReadline, rows: number): void {
  output.unmute();
  output.write('\n'.repeat(rows));
  output.mute();
}
