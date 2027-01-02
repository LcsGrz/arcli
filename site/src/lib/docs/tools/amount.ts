/** Los importes de las herramientas, en centavos enteros. Se escriben y se leen como en ARCLI (`tools.test.ts` los compara). */

/** Más que esto no es una venta: es un error de tipeo, y el número deja de ser exacto. */
const MAX_CENTS = 999_999_999_999_999;

/** `15000`, `15.000`, `1.500,5` o `$ 1.500,50`, en centavos. `undefined` si está mal escrito o no es mayor a 0. */
export function parseCents(raw: string): number | undefined {
  const match = /^\$?\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(raw.trim());
  if (!match) return undefined;

  const cents = Number(`${(match[1] ?? '').replace(/\./g, '')}${(match[2] ?? '').padEnd(2, '0')}`);

  return cents > 0 && cents <= MAX_CENTS ? cents : undefined;
}

const PESOS = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2, minimumFractionDigits: 2 });

/** `$ 1.500` o `$ 1.500,50`. */
export const formatCents = (cents: number): string => `$ ${PESOS.format(cents / 100).replace(/,00$/, '')}`;

export const AMOUNT_HINT = 'Escribilo con punto para los miles y coma para los centavos: 15.000 o 1.500,50.';
