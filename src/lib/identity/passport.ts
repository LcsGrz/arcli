import { withoutDocumentSeparators } from '../numbers/strict-integer';

const PASSPORT_MAX_DIGITS = 11;

/** El motivo de un pasaporte con otro largo. */
export const PASSPORT_LENGTH_REASON = `debe tener de 1 a ${PASSPORT_MAX_DIGITS} dígitos`;
const PASSPORT_LETTERS_REASON = 'ARCA solo recibe los números del pasaporte, sin letras';

export type PassportParseResult =
  | { readonly ok: true; readonly value: string }
  | {
      /** Los dígitos de uno con letras, si solos valen: se sugieren, nunca se usan sin preguntar. */
      readonly digits?: string;
      readonly ok: false;
      readonly reason: string;
    };

const isPassportNumber = (value: string) =>
  /^\d+$/.test(value) && value.length <= PASSPORT_MAX_DIGITS && Number(value) > 0;

/**
 * Número de pasaporte, con o sin guiones, puntos o espacios. `DocNro` es un entero de hasta 11 dígitos (WSFEv1, p. 28):
 * uno con letras no entra, y ARCA contesta un error de formato. ARCA testing aprobó una C con 11 dígitos (26/12/2026).
 */
export function parsePassport(raw: number | string): PassportParseResult {
  const value = withoutDocumentSeparators(String(raw));

  if (isPassportNumber(value)) {
    return { ok: true, value };
  }

  if (value === '' || /^\d+$/.test(value)) {
    return { ok: false, reason: PASSPORT_LENGTH_REASON };
  }

  const digits = value.replace(/\D/g, '');

  return { ok: false, reason: PASSPORT_LETTERS_REASON, ...(isPassportNumber(digits) ? { digits } : {}) };
}

/** Qué escribir en lugar de uno con letras: `written` lleva solo sus dígitos. Si sirven, lo decide quien factura. */
export function passportDigitsSuggestion(written: string): string {
  return `Con solo sus dígitos: \`${written}\`.`;
}
