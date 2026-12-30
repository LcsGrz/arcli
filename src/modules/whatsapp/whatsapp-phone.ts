/**
 * El número al que se abre el chat, como lo pide `wa.me`: solo dígitos, con el código de país. Abrir el chat de otra
 * persona con la factura es grave: lo que no se sabe con seguridad no se adivina.
 */

/** Lo que separa los dígitos en un teléfono escrito. Con cualquier otra cosa (letras, una barra) puede haber dos. */
const WRITTEN_PHONE = /^\+?[\d ().-]+$/;

/** E.164: con el código de país, hasta 15 dígitos; menos de 8 no es un número. */
const INTERNATIONAL = /^[1-9]\d{7,14}$/;

/** Un número argentino con su código de área: 10 dígitos, y el área es 11 o empieza con 2 o 3. */
const ARGENTINE_NATIONAL = /^(11|[23]\d)\d{8}$/;

/** Sin el `15` de los celulares, que va después del código de área (de 2, 3 o 4 dígitos). */
function withoutMobilePrefix(digits: string): string {
  if (digits.length !== 12) {
    return digits;
  }

  const areaLengths = digits.startsWith('11') ? [2] : [3, 4];
  const area = areaLengths.find((length) => digits.slice(length, length + 2) === '15');

  return area === undefined ? digits : digits.slice(0, area) + digits.slice(area + 2);
}

/** `undefined` si no hay teléfono o no se sabe cuál es. */
export function whatsappPhone(
  written: string,
  /** De alguien del exterior: sin `+` no se supone que sea argentino. */
  { foreign = false }: { readonly foreign?: boolean } = {},
): string | undefined {
  const trimmed = written.trim();

  if (!WRITTEN_PHONE.test(trimmed)) {
    return undefined;
  }

  const digits = trimmed.replace(/\D/g, '');

  if (trimmed.startsWith('+')) {
    return INTERNATIONAL.test(digits) ? digits : undefined;
  }

  const national = withoutMobilePrefix(digits.replace(/^0/, ''));

  // Los móviles argentinos llevan el 9 después del código de país.
  return !foreign && ARGENTINE_NATIONAL.test(national) ? `549${national}` : undefined;
}
