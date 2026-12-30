/**
 * El número al que se abre el chat, como lo pide `wa.me`: solo dígitos, con el código de país. Abrir el chat de otra
 * persona con la factura es grave: lo que no se sabe con seguridad no se adivina.
 */

/**
 * Lo que separa los dígitos en un teléfono escrito. Con cualquier otra cosa (letras, un interno, una barra) puede haber
 * dos, y la librería igual lee uno.
 */
const WRITTEN_PHONE = /^\(?\+?[\d ().-]+$/;

/**
 * El 9 después del 54 y el 0 de larga distancia, que sobran en un argentino. La librería no entiende el 9 junto con el
 * 15 (`+54 9 11 15 4444-5555`), y con el 0 toma por el 15 el comienzo de algunos números (`0264 615-0100`).
 */
const ARGENTINE_EXTRA = /^((?:\+|00)?54)9?0?|^0(?!0)/;

/** `undefined` si no hay teléfono o no se sabe cuál es. Las reglas de cada país son las de `libphonenumber-js`. */
export async function whatsappPhone(
  written: string,
  /** De alguien del exterior: sin `+` ni `00` no se supone que sea argentino. */
  { foreign = false }: { readonly foreign?: boolean } = {},
): Promise<string | undefined> {
  const trimmed = written.trim();
  const digits = trimmed.replace(/[^\d+]/g, '');

  if (!WRITTEN_PHONE.test(trimmed) || (foreign && !/^(\+|00)/.test(digits))) {
    return undefined;
  }

  // Pesa: se carga recién al armar un chat.
  const { parsePhoneNumberFromString } = await import('libphonenumber-js/max');
  const phone = parsePhoneNumberFromString(digits.replace(ARGENTINE_EXTRA, '$1'), {
    defaultCountry: 'AR',
    extract: false,
  });

  if (!phone?.isValid()) {
    return undefined;
  }

  if (phone.countryCallingCode !== '54' || phone.getType() === 'MOBILE') {
    return phone.number.slice(1);
  }

  // Sin el 9 ni el 15, un celular argentino se lee como línea fija. Lo demás (0800, 0810) no tiene chat.
  return phone.getType() === 'FIXED_LINE' ? `549${phone.nationalNumber}` : undefined;
}
