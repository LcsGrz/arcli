/**
 * Un email como se guarda: sin espacios a los costados. `undefined` si no tiene forma de email (algo, una `@` y un
 * dominio con punto, sin espacios): regla propia, para frenar un error de tipeo; no se comprueba que exista. Tampoco
 * vale con lo que en un encabezado separa o encierra direcciones (los `specials` de RFC 5322, 3.2.3) o de control.
 */
export function normalizeEmail(raw: string): string | undefined {
  const value = raw.trim();

  return /^[^\s@]+@[^\s@]+\.[^\s@.]+$/.test(value) && !/[()<>[\]:;,\\"\p{Cc}]/u.test(value) ? value : undefined;
}
