import type { CondicionIva } from '../invoices/types.js';

/** A quiénes un responsable inscripto les hace A (WSFEv1, condiciones de IVA por letra: si no coincide, error 10243). */
export const RECEIVES_A: ReadonlySet<CondicionIva> = new Set([
  'monotributista social',
  'monotributo',
  'monotributo promovido',
  'responsable inscripto',
]);

/**
 * La letra que le corresponde a una venta. `undefined` si con esas condiciones no se sabe: no se supone. No distingue a
 * quien ARCA obliga a hacer una A sujeta a retención (`letra: 'M'`).
 */
export function letraPara(
  emisor: CondicionIva | undefined,
  receptor: CondicionIva | undefined,
): 'A' | 'B' | 'C' | undefined {
  if (emisor === 'exento' || (emisor !== undefined && emisor !== 'responsable inscripto' && RECEIVES_A.has(emisor))) {
    return 'C';
  }

  if (emisor !== 'responsable inscripto' || receptor === undefined) {
    return undefined;
  }

  return RECEIVES_A.has(receptor) ? 'A' : 'B';
}
