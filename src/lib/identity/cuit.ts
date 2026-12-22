import { withoutDocumentSeparators } from '../numbers/strict-integer';

const CHECK_DIGIT_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

/** El motivo de un CUIT o CUIL que no son 11 dígitos. */
export const CUIT_LENGTH_REASON = 'debe tener 11 dígitos, con o sin guiones';

export type CuitParseResult =
  { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string };

/** Digito verificador de los primeros 10 dígitos (modulo 11). `undefined` si da 10: ARCA no asigna esos. */
function computeCheckDigit(firstTen: string): number | undefined {
  const sum = CHECK_DIGIT_WEIGHTS.reduce((total, weight, index) => total + weight * Number(firstTen[index]), 0);
  const digit = 11 - (sum % 11);

  if (digit === 11) {
    return 0;
  }

  return digit === 10 ? undefined : digit;
}

/**
 * CUIT o CUIL con o sin guiones, puntos o espacios (`20-33333333-4`, `20333333334`).
 * Devuelve los 11 dígitos si el formato y el dígito verificador son validos, o el motivo si no.
 */
export function parseCuit(raw: number | string): CuitParseResult {
  const value = withoutDocumentSeparators(String(raw));

  if (!/^\d{11}$/.test(value)) {
    return { ok: false, reason: CUIT_LENGTH_REASON };
  }

  if (computeCheckDigit(value.slice(0, 10)) !== Number(value[10])) {
    return { ok: false, reason: 'el dígito verificador no coincide; revisá que esté bien escrito' };
  }

  return { ok: true, value };
}
