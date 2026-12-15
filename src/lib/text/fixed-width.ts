/*
 * Campos de ancho fijo de los diseños de registro de ARCA y su codificación. Las reglas son las de las Especificaciones
 * del Libro IVA Digital (consideraciones generales): "numéricos con ceros a la izquierda, alfanuméricos con blancos a la
 * derecha", importes de 13 enteros y 2 decimales sin separador (campo 9 y siguientes), tipo de cambio de 4 enteros y 6
 * decimales (campo 18) y archivos "formato ANSI" en ISO 8859-1 o Windows-1252. Todas tiran `RangeError` si el valor no
 * entra: cortar o negarse es decisión de quien llama, nunca de acá.
 */

const AMOUNT_WIDTH = 15;
const RATE_INTEGER_DIGITS = 4;
const RATE_DECIMAL_DIGITS = 6;
const CRLF = Buffer.from('\r\n', 'latin1');
const LAST_LATIN1 = 0xff;
const LINE_BREAKS = new Set(['\r', '\n']);

/** Ceros a la izquierda. Tira si no es un entero no negativo (o un texto de solo dígitos) o no entra. */
export function numeric(value: number | string, width: number): string {
  const digits = typeof value === 'number' ? integerDigits(value) : value;

  if (!/^\d+$/.test(digits)) {
    throw new RangeError(`"${String(value)}" no es un número entero no negativo.`);
  }

  return fit(digits.padStart(width, '0'), width, value);
}

/** Blancos a la derecha. Tira si el texto es más largo que el ancho: cortar es decisión de quien llama. */
export function alpha(value: string, width: number): string {
  return fit(value.padEnd(width, ' '), width, value);
}

/**
 * Un importe de 15 posiciones, 13 enteros y 2 decimales, sin separador. Negativo, con `-` en la primera posición
 * (Especificaciones, consideraciones generales 1: "si los campos resultaran negativos"). Tira si no es un entero de
 * centavos o no entra.
 */
export function amount(centavos: number): string {
  if (!Number.isSafeInteger(centavos)) {
    throw new RangeError(`${centavos} no es un importe en centavos enteros.`);
  }

  if (centavos < 0) {
    return `-${numeric(-centavos, AMOUNT_WIDTH - 1)}`;
  }

  return numeric(centavos, AMOUNT_WIDTH);
}

/**
 * Un tipo de cambio de 10 posiciones, 4 enteros y 6 decimales, sin separador, desde el texto decimal guardado
 * (`"1452.123456"`). Tira con 10000 o más, con más de 6 decimales (no redondea: los ceros de más sí se aceptan) o con
 * algo que no es un número.
 */
export function rate(cotizacion: string): string {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(cotizacion);

  if (!match) {
    throw new RangeError(`"${cotizacion}" no es un tipo de cambio.`);
  }

  const [, integerPart = '', decimalPart = ''] = match;
  const units = integerPart.replace(/^0+(?=\d)/, '');
  const decimals = decimalPart.replace(/0+$/, '');

  if (units.length > RATE_INTEGER_DIGITS || decimals.length > RATE_DECIMAL_DIGITS) {
    throw new RangeError(`El tipo de cambio ${cotizacion} no entra en 4 enteros y 6 decimales.`);
  }

  return `${units.padStart(RATE_INTEGER_DIGITS, '0')}${decimals.padEnd(RATE_DECIMAL_DIGITS, '0')}`;
}

/**
 * Lo que no está en Latin-1 y tiene un equivalente claro. El resto se prueba sin las tildes (NFKD: `ő` → `o`) y, si
 * tampoco entra, se saca. [S] Las Especificaciones del Libro IVA Digital solo piden ISO 8859-1 o Windows-1252: cada
 * equivalente (`€` → `EUR`, comillas y rayas) es una elección de ARCLI, no de la fuente.
 */
const LATIN1_EQUIVALENTS: Readonly<Record<string, string>> = {
  '\u0152': 'OE',
  '\u0153': 'oe',
  '\u2010': '-',
  '\u2011': '-',
  '\u2012': '-',
  '\u2013': '-',
  '\u2014': '-',
  '\u2015': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201a': "'",
  '\u201b': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u201e': '"',
  '\u201f': '"',
  '\u2026': '...',
  '\u2032': "'",
  '\u2033': '"',
  '\u20ac': 'EUR',
  '\u2212': '-',
};

/** Un salto de línea o una tabulación en un nombre separa palabras: va un blanco. Los demás de control se sacan. */
const WHITESPACE_CONTROLS = new Set(['\t', '\n', '\u000b', '\f', '\r', '\u0085']);

/**
 * El texto en Latin-1 imprimible: NFC, lo que tiene un equivalente se reemplaza (`€` → `EUR`, comillas tipográficas
 * → `"` y `'`, rayas → `-`) y lo demás se saca, también los caracteres de control (un salto de línea o una tabulación
 * pasa a un blanco). `replaced`, si cambió algo además de la normalización.
 */
export function toLatin1(text: string): { readonly replaced: boolean; readonly text: string } {
  const normalized = text.normalize('NFC');
  let result = '';

  for (const character of normalized) {
    result += latin1Equivalent(character);
  }

  return { replaced: result !== normalized, text: result };
}

/** Cuántas líneas tiene un archivo de `latin1Lines`: cada una termina con CRLF, también la última. */
export function countLatin1Lines(file: Buffer): number {
  return file.toString('latin1').split('\r\n').length - 1;
}

/** Cada línea con CRLF (también la última), en Latin-1. Tira con un carácter fuera de Latin-1: nunca escribe `?`. */
export function latin1Lines(lines: readonly string[]): Buffer {
  return Buffer.concat(
    lines.flatMap((line) => {
      if ([...line].some((character) => codePoint(character) > LAST_LATIN1 || LINE_BREAKS.has(character))) {
        throw new RangeError(`La línea "${line}" tiene un carácter que no se puede escribir en Latin-1.`);
      }

      return [Buffer.from(line, 'latin1'), CRLF];
    }),
  );
}

function latin1Equivalent(character: string): string {
  if (isPrintableLatin1(character)) {
    return character;
  }

  if (WHITESPACE_CONTROLS.has(character)) {
    return ' ';
  }

  const equivalent = LATIN1_EQUIVALENTS[character];

  if (equivalent !== undefined) {
    return equivalent;
  }

  const withoutMarks = character.normalize('NFKD').replace(/\p{M}/gu, '');

  return withoutMarks !== '' && [...withoutMarks].every(isPrintableLatin1) ? withoutMarks : '';
}

/** Latin-1 sin los de control: del blanco a `~` y del blanco duro a `ÿ`. */
function isPrintableLatin1(character: string): boolean {
  const code = codePoint(character);

  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= LAST_LATIN1);
}

function codePoint(character: string): number {
  return character.codePointAt(0) ?? 0;
}

/** Los dígitos de un entero no negativo, o un texto que no lo es para que `numeric` tire. */
function integerDigits(value: number): string {
  return Number.isSafeInteger(value) && value >= 0 ? String(value) : 'no';
}

function fit(written: string, width: number, value: number | string): string {
  if (written.length > width) {
    throw new RangeError(`"${String(value)}" no entra en ${width} posiciones.`);
  }

  return written;
}
