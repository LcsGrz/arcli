/**
 * Acceso a elementos para los tests con `noUncheckedIndexedAccess`: en vez de tapar el `undefined` con `!`,
 * el test falla con un mensaje claro si el elemento no está.
 */

/** El elemento `index` de la lista (negativo cuenta desde el final, como `Array.at`); tira si no está. */
export function at<T>(items: ArrayLike<T>, index: number): T {
  const position = index < 0 ? items.length + index : index;
  const item = items[position];
  if (item === undefined) {
    throw new Error(`Falta el elemento ${index}: la lista tiene ${items.length}.`);
  }
  return item;
}

/** El primer elemento de la lista; tira si está vacía. */
export function first<T>(items: ArrayLike<T>): T {
  return at(items, 0);
}

/** El valor de `key` en el registro; tira si no está. */
export function entry<T>(record: Readonly<Record<string, T>>, key: string): T {
  const value = record[key];
  if (value === undefined) {
    throw new Error(`Falta la clave ${key}.`);
  }
  return value;
}
