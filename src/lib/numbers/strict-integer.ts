/** Entero positivo escrito solo con digitos: `3` si, `3a`, `3.5` o `-3` no. */
export function parseStrictInteger(raw: string): number | undefined {
  const value = raw.trim();

  return /^\d+$/.test(value) ? Number(value) : undefined;
}

/** El motivo de un punto de venta, un numero o cualquier otro entero que no es mayor a 0. */
export const POSITIVE_INTEGER_REASON = 'tiene que ser un número entero positivo';

/** Mayor a 0 y sin decimales: la regla de `POSITIVE_INTEGER_REASON`. */
export function isPositiveInteger(value: number | undefined): value is number {
  return value !== undefined && Number.isInteger(value) && value >= 1;
}

/** Un documento sin guiones, puntos ni espacios, como quedan `20-11111111-2` o `30.111.222`. */
export function withoutDocumentSeparators(raw: string): string {
  return raw.replace(/[-.\s]/g, '');
}

/** Numero de documento (CUIT, CUIL o DNI), con o sin separadores (`withoutDocumentSeparators`). */
export function parseDocumentNumber(raw: string): number | undefined {
  return parseStrictInteger(withoutDocumentSeparators(raw));
}
