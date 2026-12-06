/** Sin mayusculas ni tildes: "dolar" encuentra "Dólar" y "eur", "EURO". */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** Las palabras de lo escrito, sin mayusculas ni tildes: dos textos con las mismas filtran igual. */
export function searchWords(term: string): string[] {
  return normalizeSearchText(term).split(/\s+/).filter(Boolean);
}

/** Si dos textos buscan lo mismo: sin mayusculas ni tildes, y un espacio o un Tab de mas no cambian la busqueda. */
export function sameSearch(left: string, right: string): boolean {
  return searchWords(left).join(' ') === searchWords(right).join(' ');
}

/**
 * Si `text` tiene cada palabra de `term`, en cualquier orden, sin mayusculas ni tildes: "dolar canad" encuentra
 * "Dólares canadienses (CAD)". Sin nada escrito, todo coincide. La usan las listas del asistente y la busqueda de
 * clientes guardados (CLIENTES-1), para que filtren igual.
 */
export function containsSearchWords(text: string, term: string): boolean {
  const haystack = normalizeSearchText(text);

  return searchWords(term).every((word) => haystack.includes(word));
}

/**
 * Qué tan bien coincide `text` con lo escrito, para ordenar las que coinciden (no decide cuáles coinciden: eso es
 * `containsSearchWords`). Cada palabra escrita suma 2 si es una palabra entera del texto ("c" en "Factura C"), 1 si
 * es el comienzo de una ("fac" en "Factura") y 0 si solo está adentro de otra ("c" en "Factura"). Así "factura c"
 * pone primero la Factura C, aunque la "c" de "factura" también coincida en la A y la B.
 *
 * @internal Exportado para los tests.
 */
export function searchRank(text: string, term: string): number {
  const textWords = normalizeSearchText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  // Un número escrito se compara también sin los ceros de adelante: "12" es la palabra entera de "00000012".
  const numberWords = [
    ...textWords,
    ...textWords.flatMap((word) => (/^0+\d/.test(word) ? [word.replace(/^0+(?=\d)/, '')] : [])),
  ];

  return searchWords(term).reduce((total, word) => {
    const candidates = /^\d+$/.test(word) ? numberWords : textWords;

    return total + (candidates.includes(word) ? 2 : candidates.some((textWord) => textWord.startsWith(word)) ? 1 : 0);
  }, 0);
}

/**
 * Las de `items` ordenadas por `searchRank` contra lo escrito, de la que mejor coincide a la que peor; las que
 * empatan quedan en el orden en que venían.
 */
export function sortBySearchRank<T>(items: readonly T[], textOf: (item: T) => string, term: string): T[] {
  return items
    .map((item, position) => ({ item, position, rank: searchRank(textOf(item), term) }))
    .sort((left, right) => right.rank - left.rank || left.position - right.position)
    .map(({ item }) => item);
}

/** Un tramo de un texto: desde `start` hasta antes de `end`, en posiciones del texto original. */
export interface SearchMatch {
  readonly end: number;
  readonly start: number;
}

/**
 * Dónde aparece cada palabra de `term` en `text`, con la misma comparación que `containsSearchWords` (sin mayúsculas
 * ni tildes), en posiciones del texto original y sin superponerse: para resaltar lo que coincidió.
 */
export function findSearchMatches(text: string, term: string): SearchMatch[] {
  // Cada letra normalizada apunta a la letra original de la que salió (una `é` da `e`; una `é` en NFD, también).
  const origin: number[] = [];
  let haystack = '';

  for (let index = 0; index < text.length;) {
    const codePoint = text.codePointAt(index) ?? 0;
    const char = String.fromCodePoint(codePoint);
    const normalized = normalizeSearchText(char);

    haystack += normalized;
    origin.push(...Array.from({ length: normalized.length }, () => index));
    index += char.length;
  }

  const ranges = searchWords(term).flatMap((word) => {
    const found: SearchMatch[] = [];

    for (let at = haystack.indexOf(word); at !== -1; at = haystack.indexOf(word, at + word.length)) {
      const last = origin[at + word.length - 1] ?? text.length - 1;
      let end = last + String.fromCodePoint(text.codePointAt(last) ?? 0).length;

      // Los acentos sueltos (NFD) que siguen van con su letra: no se parte una letra de su acento.
      while (end < text.length && /\p{M}/u.test(String.fromCodePoint(text.codePointAt(end) ?? 0))) {
        end += String.fromCodePoint(text.codePointAt(end) ?? 0).length;
      }

      found.push({ end, start: origin[at] ?? 0 });
    }

    return found;
  });

  return ranges
    .sort((left, right) => left.start - right.start)
    .reduce<SearchMatch[]>((merged, range) => {
      const previous = merged.at(-1);

      if (previous && range.start <= previous.end) {
        merged[merged.length - 1] = { end: Math.max(previous.end, range.end), start: previous.start };
      } else {
        merged.push(range);
      }

      return merged;
    }, []);
}
