import type { VoucherRecord } from '../../modules/vouchers/voucher-record-store';

/**
 * Completar `extras` (LIBRO-1): lo que no tiene columna, con espacio de nombres. Se suman las claves que faltan, en
 * profundidad, y nunca se pisa lo que ya estaba.
 */

/** Las claves de `extras` que faltaban, en profundidad; las que ya estaban no se pisan. `undefined` si no suma nada. */
export function mergeExtras(stored: unknown, incoming: VoucherRecord['extras']): string | undefined {
  if (incoming === undefined) {
    return undefined;
  }

  const current = typeof stored === 'string' ? (JSON.parse(stored) as Record<string, unknown>) : {};
  const merged = fillMissing(current, incoming);

  return JSON.stringify(merged) === JSON.stringify(current) ? undefined : JSON.stringify(merged);
}

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Suma las claves que faltan, en profundidad entre objetos; lo que ya está (también una lista) no se pisa. */
function fillMissing(
  current: Readonly<Record<string, unknown>>,
  incoming: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...current };

  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined) {
      continue;
    }

    const existing = merged[key];

    if (!(key in merged)) {
      merged[key] = value;
    } else if (isPlainObject(existing) && isPlainObject(value)) {
      merged[key] = fillMissing(existing, value);
    }
  }

  return merged;
}
