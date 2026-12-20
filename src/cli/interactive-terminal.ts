/** Hay alguien para contestar: la entrada y la salida son una terminal (no un pipe, un archivo ni CI). */
export function isInteractiveTerminal(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}
