import { parseDocumentNumber, withoutDocumentSeparators } from '../numbers/strict-integer';

export type DniParseResult =
  { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string };

const DNI_MIN_DIGITS = 6;
const DNI_MAX_DIGITS = 8;
const DNI_DIGITS = new RegExp(`^\\d{${DNI_MIN_DIGITS},${DNI_MAX_DIGITS}}$`);

/** El motivo de un DNI invalido. */
export const DNI_LENGTH_REASON = `debe tener de ${DNI_MIN_DIGITS} a ${DNI_MAX_DIGITS} dígitos`;

/**
 * DNI de 6 a 8 dígitos, con o sin puntos (`30.123.456`). Regla propia: ARCA acepta cualquier DocNro de hasta 11
 * dígitos (WSFEv1, p. 28) y testing aprobó una B a DNI 543210. Desde 6 dígitos entran las LE y LC viejas; menos es
 * casi seguro un error de tipeo. Devuelve los dígitos o el motivo.
 */
export function parseDni(raw: number | string): DniParseResult {
  const value = String(raw).trim().replace(/\./g, '');

  if (!DNI_DIGITS.test(value)) {
    return { ok: false, reason: DNI_LENGTH_REASON };
  }

  return { ok: true, value };
}

/**
 * Un DNI tipeado (`--dni` o la pregunta del asistente), con guiones, puntos o espacios, como el numero que va a ARCA.
 * Los ceros de adelante cuentan: `05123456` vale (los DNI de menos de 10 millones tienen un digito menos) y con mas de
 * 8 digitos (`030111222`) sobra uno, asi que da `undefined`, igual que lo que no es un numero.
 */
export function parseDniNumber(raw: string): number | undefined {
  return withoutDocumentSeparators(raw).length > DNI_MAX_DIGITS ? undefined : parseDocumentNumber(raw);
}
