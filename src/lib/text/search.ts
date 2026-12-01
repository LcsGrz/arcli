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
