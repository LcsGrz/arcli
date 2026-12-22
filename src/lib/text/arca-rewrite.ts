/** Lo que ARCA pone en lugar de una letra que no guarda. */
export const ARCA_LOST_LETTER = '¿';

/**
 * Si `received` es `sent` como lo devuelve WSFEX: con `¿` en cada letra que no es Latin-1 y lo demás igual. No está en el
 * manual: visto en testing el 22/12/2026 (se mandó "Łódź O’Neill" y volvió "¿ód¿ O¿Neill").
 */
export function isArcaRewrite(sent: string, received: string): boolean {
  return sent !== received && sent.replace(/[^\p{ASCII}\u0080-\u00ff]/gu, ARCA_LOST_LETTER) === received;
}
