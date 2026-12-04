/** Las palabras que van en minúscula en medio de un nombre: `República de Corea`, `Trinidad y Tobago`. */
const LOWERCASE_WORDS = new Set(['de', 'del', 'e', 'el', 'en', 'la', 'las', 'los', 'y']);

/**
 * Un nombre que llega todo en mayúsculas (`ESTADOS UNIDOS`, como los países de la tabla de ARCA) con cada palabra en
 * mayúscula inicial: `Estados Unidos`. Las de unión van en minúscula, salvo al principio. Con guiones o paréntesis,
 * cada parte igual: `GUINEA-BISSAU` da `Guinea-Bissau`.
 */
export function titleCaseName(text: string): string {
  return text
    .trim()
    .toLocaleLowerCase('es-AR')
    .split(/(\s+|-|\()/)
    .map((part, index) =>
      index > 0 && LOWERCASE_WORDS.has(part) ? part : `${part.charAt(0).toLocaleUpperCase('es-AR')}${part.slice(1)}`,
    )
    .join('');
}
