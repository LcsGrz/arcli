/**
 * Los signos que no están en Latin-1 y tienen uno simple que dice exactamente lo mismo: comillas, apóstrofos, primas,
 * guiones y rayas. Las usan la E (`toArcaText`) y el Libro IVA (`toLatin1`).
 */
export const PLAIN_SIGNS: Readonly<Record<string, string>> = {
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
  '\u2032': "'",
  '\u2033': '"',
  '\u2212': '-',
};

const SIGNS = new RegExp(`[${Object.keys(PLAIN_SIGNS).join('')}]`, 'g');

/** Los espacios de Unicode menos el común y el duro, que sí están en Latin-1. */
const ODD_SPACES = /[\u1680\u2000-\u200a\u202f\u205f\u3000]/g;

/**
 * Los de ancho cero que no dicen nada. Los que unen o separan letras (U+200C y U+200D) cambian lo escrito en otros
 * alfabetos y en los emoji: no se sacan.
 */
const ZERO_WIDTH = /\u200b|\u2060|\ufeff/g;

/** El texto con los signos y espacios que tienen un equivalente exacto cambiados por el simple. No toca ninguna letra. */
export function withPlainSigns(text: string): string {
  return text
    .replace(SIGNS, (sign) => PLAIN_SIGNS[sign] ?? sign)
    .replace(ODD_SPACES, ' ')
    .replace(ZERO_WIDTH, '');
}
