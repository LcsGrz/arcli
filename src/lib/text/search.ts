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
