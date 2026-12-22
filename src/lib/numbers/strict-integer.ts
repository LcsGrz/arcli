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

/** Numero de documento (CUIT, CUIL o DNI): acepta guiones, puntos y espacios, como `20-11111111-2` o `30.111.222`. */
export function parseDocumentNumber(raw: string): number | undefined {
  return parseStrictInteger(raw.replace(/[-.\s]/g, ''));
}
