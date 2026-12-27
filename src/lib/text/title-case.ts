const LOCALE = 'es-AR';

/** Las palabras que van en minúscula en medio de un nombre: `República de Corea`, `Trinidad y Tobago`. */
const LOWERCASE_WORDS = new Set(['de', 'del', 'e', 'el', 'en', 'la', 'las', 'los', 'y']);

/** Una abreviatura con puntos (`EE.UU.`, `S.A.`), quizá cerrando un paréntesis: va como viene. */
const ABBREVIATION = /^(?:\p{L}{1,3}\.)+\)?$/u;

/** Una palabra con elisión (`D'IVOIRE`): la letra de antes del apóstrofo y el resto. */
const ELISION = /^(\p{L})(['’])(.+)$/u;

/** El texto con la primera letra en mayúscula: `testing` da `Testing`. */
export function upperFirst(text: string): string {
  return `${text.charAt(0).toLocaleUpperCase(LOCALE)}${text.slice(1)}`;
}

/**
 * El texto con la primera letra en minúscula, para seguir una oración (`No se pudo…: falta la ruta`). Si la primera
 * palabra tiene otra mayúscula, es una sigla o un nombre (`ARCA`, `CUIT`, `WSAA`, `WSFEv1`) y queda como está.
 */
export function lowerFirst(text: string): string {
  const firstWord = /^\S*/u.exec(text)?.[0] ?? '';

  if (/\p{Lu}/u.test(firstWord.slice(1))) {
    return text;
  }

  return `${text.charAt(0).toLocaleLowerCase(LOCALE)}${text.slice(1)}`;
}

/** El texto con su punto final, para seguir con otra oración. */
export const asSentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

function titleCaseWord(part: string, index: number): string {
  if (ABBREVIATION.test(part)) {
    return part;
  }

  const lower = part.toLocaleLowerCase(LOCALE);

  if (index > 0 && LOWERCASE_WORDS.has(lower)) {
    return lower;
  }

  const elision = ELISION.exec(lower);

  if (elision) {
    const [, letter = '', apostrophe = '', rest = ''] = elision;

    return `${index > 0 ? letter : upperFirst(letter)}${apostrophe}${upperFirst(rest)}`;
  }

  return upperFirst(lower);
}

/**
 * Un nombre que llega todo en mayúsculas (`ESTADOS UNIDOS`, como los países de la tabla de ARCA) con cada palabra en
 * mayúscula inicial: `Estados Unidos`. Las de unión van en minúscula, salvo al principio. Con guiones o paréntesis,
 * cada parte igual: `GUINEA-BISSAU` da `Guinea-Bissau`. Las abreviaturas con puntos quedan como vienen (`EE.UU.`) y
 * la elisión va en minúscula: `COTE D'IVOIRE` da `Cote d'Ivoire`.
 */
export function titleCaseName(text: string): string {
  return text
    .trim()
    .split(/(\s+|-|\()/)
    .map((part, index) => titleCaseWord(part, index))
    .join('');
}
