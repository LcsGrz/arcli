/** Los caracteres de control (CR, LF, tabulación, NEL…) y los separadores de línea y de párrafo de Unicode. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;

/** El texto en una sola línea: un salto o cualquier carácter de control pasa a un espacio. */
export function toSingleLine(text: string): string {
  return text.replace(BREAKS, ' ').trim();
}
