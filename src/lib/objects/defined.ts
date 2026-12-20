/** Sin las claves en `undefined`: lo que no se sabe no aparece. */
export function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}
