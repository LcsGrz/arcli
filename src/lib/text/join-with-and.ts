/** `a, b y c`; con uno solo, ese. El último separador cambia para `a, b o c` (`' o '`) o `a, b, y c` (`', y '`). */
export function joinWithAnd(items: readonly string[], lastSeparator = ' y '): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')}${lastSeparator}${items.at(-1)}` : (items[0] ?? '');
}
