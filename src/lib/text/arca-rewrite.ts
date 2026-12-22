import { withPlainSigns } from './plain-signs';

/** Lo que ARCA pone en lugar de una letra que no guarda. */
export const ARCA_LOST_LETTER = '¿';

/** Lo que no es Latin-1, por unidad UTF-16 (sin `u`): un emoji son dos y vuelve como dos `¿`. */
const OUTSIDE_LATIN1 = /[\u0100-\uffff]/g;

/** Lo que no se ve: se nombra por su código. */
const INVISIBLE = /^[\p{Default_Ignorable_Code_Point}\p{C}\p{Z}]+$/u;

const LETTERS = new Intl.Segmenter('es', { granularity: 'grapheme' });

/**
 * Un texto como se manda a WSFEX: con los signos que tienen un equivalente exacto cambiados (`withPlainSigns`) y las
 * tildes compuestas (NFC), porque de una tilde suelta ARCA guarda `¿`. Lo demás queda igual, aunque ARCA no lo guarde.
 */
export function toArcaText(text: string): string {
  return withPlainSigns(text.normalize('NFC'));
}

/**
 * `sent` como lo devuelve WSFEX: con `¿` en lo que no es Latin-1 y lo demás igual. No está en el manual: visto en
 * testing el 22/12/2026 (se mandó "Łódź O’Neill" y volvió "¿ód¿ O¿Neill"; un emoji, "¿¿").
 */
export function arcaRewrite(sent: string): string {
  return sent.replace(OUTSIDE_LATIN1, ARCA_LOST_LETTER);
}

/** Si `received` es `sent` con las letras que ARCA cambió, y nada más. */
export function isArcaRewrite(sent: string, received: string): boolean {
  return sent !== received && arcaRewrite(sent) === received;
}

/**
 * Si de `received` no quedó ninguna letra ni número, solo `¿`: puede ser cualquier texto del mismo largo.
 *
 * @internal Exportada para comparar los comprobantes pendientes (`matchVoucher`), que todavía no tiene uso.
 */
export function isAllLostInArca(received: string): boolean {
  return received.includes(ARCA_LOST_LETTER) && !/[\p{L}\p{N}]/u.test(received);
}

/**
 * Si `text` puede ser lo que ARCA guardó como `received`: lo mismo, con una letra cualquiera donde hay un `¿`. Si solo
 * quedaron `¿` no se sabe: no.
 */
export function fitsArcaRewrite(text: string, received: string): boolean {
  const letters = [...text];
  const stored = [...received];

  return (
    !isAllLostInArca(received) &&
    letters.length === stored.length &&
    stored.every((letter, index) => letter === ARCA_LOST_LETTER || letter === letters[index])
  );
}

/** Las letras de `text` que ARCA cambia por `¿`, sin repetir y como se ven; una que no se ve, `U+200D`. */
export function lettersLostInArca(text: string): string[] {
  const lost = [...LETTERS.segment(text)].flatMap(({ segment }) => {
    const outside = segment.match(OUTSIDE_LATIN1)?.join('') ?? '';

    if (!INVISIBLE.test(outside)) {
      return outside ? [segment] : [];
    }

    return [...outside].map(
      (character) => `U+${character.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0')}`,
    );
  });

  return [...new Set(lost)];
}
