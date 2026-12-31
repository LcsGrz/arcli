import { defined } from '../../lib/objects/defined';

/** Cambiar algo guardado para reusar (clientes e ítems): cómo queda y qué cambia, dato por dato. */

/** Lo que el store agrega a los datos al guardar. */
export interface SavedStamps {
  readonly createdAt: string;
  readonly id: string;
  readonly lastUsedAt?: string;
  readonly updatedAt: string;
}

const STAMP_KEYS = new Set<string>(['createdAt', 'id', 'lastUsedAt', 'updatedAt'] satisfies Array<keyof SavedStamps>);

type Changes<Data> = { readonly [K in keyof Data]?: Data[K] | null };

/**
 * Los datos de `stored` (sin lo que agrega el store) con `changes`: lo que no está no cambia y `null` lo vacía. Sin
 * validar.
 */
export function applyChanges<Data extends object>(stored: Data, changes: Changes<Data>): Data {
  const merged: Record<string, unknown> = Object.fromEntries(
    Object.entries(stored).filter(([key]) => !STAMP_KEYS.has(key)),
  );

  for (const [key, value] of Object.entries(changes)) {
    if (value === null) {
      delete merged[key];
    } else if (value !== undefined) {
      merged[key] = value;
    }
  }

  return merged as Data;
}

/** Un dato con su nombre, como se lee. Sin texto, está vacío. */
export type SavedText = readonly [dato: string, text: string | undefined];

/** Un dato que cambia, como se lee. Sin `antes`, no estaba; sin `ahora`, se vacía. */
export interface SavedChangeText {
  readonly ahora?: string;
  readonly antes?: string;
  readonly dato: string;
}

/** Lo que cambia de verdad. `textsOf` da siempre los mismos datos, en el mismo orden. */
export function savedChangeTexts<Data>(
  before: Data,
  after: Data,
  textsOf: (data: Data) => readonly SavedText[],
): SavedChangeText[] {
  const previous = textsOf(before);

  return textsOf(after)
    .map(([dato, ahora], index) => ({ ahora, antes: previous[index]?.[1], dato }))
    .filter(({ ahora, antes }) => ahora !== antes)
    .map(defined);
}
