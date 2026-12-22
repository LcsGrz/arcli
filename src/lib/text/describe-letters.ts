import { joinWithAnd } from './join-with-and';

/** Lo que no se ve: se nombra por su código. */
export const INVISIBLE = /^[\p{Default_Ignorable_Code_Point}\p{C}\p{Z}]+$/u;

/** `U+200D`. */
export function letterCode(letter: string): string {
  return `U+${(letter.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Un texto entero en otro alfabeto tiene cientos de letras: con estas se entiende cuál es. */
const MAX_LISTED_LETTERS = 10;

/** `"Ł", "ź" y 3 más`. Una que no se ve, por su código. */
export function describeLetters(letters: readonly string[]): string {
  const listed = letters
    .slice(0, MAX_LISTED_LETTERS)
    .map((letter) => `"${INVISIBLE.test(letter) ? [...letter].map(letterCode).join(' ') : letter}"`);
  const more = letters.length - listed.length;

  return joinWithAnd(more > 0 ? [...listed, `${more} más`] : listed);
}
