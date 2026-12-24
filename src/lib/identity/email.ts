/**
 * Un email como se guarda: sin espacios a los costados. `undefined` si no tiene forma de email (algo, una `@` y un
 * dominio con punto, sin espacios): regla propia, para frenar un error de tipeo; no se comprueba que exista.
 */
export function normalizeEmail(raw: string): string | undefined {
  const value = raw.trim();

  return /^[^\s@]+@[^\s@]+\.[^\s@.]+$/.test(value) ? value : undefined;
}
