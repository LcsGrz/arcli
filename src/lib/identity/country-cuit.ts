import { withoutDocumentSeparators } from '../numbers/strict-integer';

import type { CuitParseResult } from './cuit';

/** El motivo de un CUIT de país que no son 11 dígitos. */
const COUNTRY_CUIT_LENGTH_REASON = 'tiene que tener 11 dígitos, con o sin guiones';

/**
 * El CUIT del país de un cliente del exterior, con o sin guiones, puntos o espacios (`50-00000016-6`). Solo los 11
 * dígitos, sin el verificador: que exista y sea del destino lo dice la tabla de ARCA (DST_CUIT) al facturar.
 */
export function parseCountryCuit(raw: string): CuitParseResult {
  const value = withoutDocumentSeparators(raw);

  return /^\d{11}$/.test(value) ? { ok: true, value } : { ok: false, reason: COUNTRY_CUIT_LENGTH_REASON };
}
