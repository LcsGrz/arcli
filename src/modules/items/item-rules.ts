import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { formatArgentineAmount } from '../../lib/numbers/argentine-amount';
import { currencyCodeLengthReason } from '../../lib/text/currency-code';
import { containsSearchWords, normalizeSearchText, searchWords } from '../../lib/text/search';
import { toSingleLine } from '../../lib/text/single-line';
import { parseBillingItem } from '../billing/billing.items';
import { toArcaCurrencyCode } from '../catalog/currency-codes';
import { EXPORT_AMOUNT_ONLY_UNIT_NAMES } from '../catalog/export-values';
import { DEFAULT_UNIT, findCommonUnit } from '../catalog/units';
import { commandSafeAlias, normalizeClientAlias } from '../clients/client-rules';

import { itemNotFoundError } from './item-errors';
import type { ItemData, StoredItem } from './item-store';

/** Las reglas puras de los ítems guardados. Son propias de ARCLI: un ítem guardado no va a ARCA hasta que se factura. */

/** El importe más grande que recibe ARCA, 13 enteros y 2 decimales (`ImpTotal`, WSFEv1): un precio mayor no se puede facturar. */
const MAX_PRICE = 9_999_999_999_999.99;

/** `seña/anticipo` y `bonificación`, también cada nombre suelto: van con importe negativo o propio de cada comprobante. */
const NOT_SAVED_UNITS = new Set(
  Object.values(EXPORT_AMOUNT_ONLY_UNIT_NAMES)
    .map(normalizeSearchText)
    .flatMap((name) => [name, ...name.split('/')]),
);

function assertUnit(unit: string): void {
  const singular = normalizeSearchText(unit).replace(/(?<=n)es$|s$/, '');

  if (NOT_SAVED_UNITS.has(singular)) {
    throw new InputValidationError(
      `La unidad "${unit}" no se guarda: las señas y las bonificaciones son de cada comprobante.`,
    );
  }
}

/** El precio más alto y el más bajo que se guardan. El 0 vale, como al facturar. */
export function assertItemPrice(description: string, price: number): void {
  if (price > MAX_PRICE) {
    throw new InputValidationError(
      `El precio del ítem "${description}" es demasiado alto: ARCA recibe hasta ${formatArgentineAmount(MAX_PRICE)}.`,
    );
  }
}

/** El alias como se guarda: con la regla del de un cliente y sin lo que lo confundiría en un comprobante. */
function parseAlias(raw: string): string {
  // `|` separa las partes de `--item`.
  const reason = raw.includes('|')
    ? 'no puede llevar "|"'
    : raw.trim().startsWith('@')
      ? 'no puede empezar con "@"'
      : undefined;
  const alias = normalizeClientAlias(raw, 'una cantidad');

  if (reason !== undefined || !alias.ok) {
    throw new InputValidationError(
      describeInvalidInput('El alias', reason ?? (alias.ok ? '' : alias.reason), raw.trim()),
    );
  }

  return alias.value;
}

/** El código de ARCA de una moneda escrita como en `--moneda`: ISO o de ARCA. */
export function parseItemCurrency(raw: string): string {
  const code = raw.trim().toUpperCase();
  const reason = currencyCodeLengthReason(code);

  if (reason !== undefined) {
    throw new InputValidationError(
      describeInvalidInput('La moneda', `${reason}, como ARS, USD o DOL`, raw.trim()),
      undefined,
      'Las ves con `arcli parametros monedas`.',
    );
  }

  return toArcaCurrencyCode(code);
}

/**
 * Un ítem validado y como se guarda. La descripción, el precio, la unidad y el código siguen las reglas de un `--item` de
 * A, B y C (`parseBillingItem`), así lo guardado siempre se puede facturar.
 */
export function normalizeItem(data: ItemData): ItemData {
  const { code, description, unit, unitPrice } = parseBillingItem({
    code: data.codigo === undefined ? undefined : toSingleLine(data.codigo),
    description: toSingleLine(data.descripcion).normalize('NFC'),
    quantity: 1,
    unit: toSingleLine(data.unidad),
    unitPrice: data.precio,
  });

  assertItemPrice(description, unitPrice);

  if (unit !== undefined) {
    assertUnit(unit);
  }

  return {
    ...(data.alias === undefined ? {} : { alias: parseAlias(data.alias) }),
    ...(code === undefined ? {} : { codigo: code }),
    descripcion: description,
    moneda: parseItemCurrency(data.moneda),
    precio: unitPrice,
    // Una común, en cualquiera de sus formas ("kilos", "hs"), por su singular; otra, como se escribió.
    unidad: unit === undefined ? DEFAULT_UNIT : (findCommonUnit(unit)?.singular ?? unit),
  };
}

/** La `@` marca un ítem guardado al facturar: en `arcli items` sobra, y `@remera` se lee como `remera`. */
export const withoutItemMark = (text: string): string => text.trim().replace(/^@/, '');

/** Los que tienen cada palabra de `term` en la descripción, el alias o el código, sin tildes ni mayúsculas. */
export function searchItems(items: readonly StoredItem[], term = ''): readonly StoredItem[] {
  return items.filter(({ alias, codigo, descripcion }) =>
    containsSearchWords([descripcion, alias, codigo].filter(Boolean).join('\n'), withoutItemMark(term)),
  );
}

/** Cuántos parecidos sugiere `ITEM_NOT_FOUND`. */
const SIMILAR_ITEMS = 3;

/** `Remera lisa (remera)`: cómo se llama y, si tiene, su alias. Con los dos se encuentra. */
export const itemName = ({ alias, descripcion }: Pick<StoredItem, 'alias' | 'descripcion'>): string =>
  alias === undefined ? descripcion : `${descripcion} (${alias})`;

/** Si un alias, ya normalizado, lo tiene otro. El store lo vuelve a mirar al guardar: esto es para avisar antes. */
export const isAliasTaken = (others: readonly StoredItem[], alias: string): boolean =>
  others.some((item) => item.alias === alias);

/** Los que tienen esa descripción entera, sin importar tildes, mayúsculas ni una `@` adelante. */
export function itemsNamed(items: readonly StoredItem[], description: string): readonly StoredItem[] {
  const keyOf = (text: string) => searchWords(withoutItemMark(text)).join(' ');
  const key = keyOf(description);

  return items.filter(({ descripcion }) => keyOf(descripcion) === key);
}

/**
 * El ítem de `<item>`: por id, alias o descripción entera, en ese orden y sin importar tildes, mayúsculas ni una `@`
 * adelante. Si la
 * descripción es de más de uno, un error que los nombra. Si no está, `ITEM_NOT_FOUND` con hasta 3 parecidos.
 */
export function findItem(items: readonly StoredItem[], ref: string): StoredItem {
  const key = searchWords(withoutItemMark(ref)).join(' ');
  const direct = items.find(({ id }) => id === key) ?? items.find(({ alias }) => alias === key);

  if (direct) {
    return direct;
  }

  const [found, ...others] = itemsNamed(items, ref);

  if (found === undefined) {
    const similar = key === '' ? [] : searchItems(items, ref).slice(0, SIMILAR_ITEMS);

    throw itemNotFoundError(
      ref.trim(),
      similar.length > 0 ? `Parecidos: ${similar.map(itemName).join(', ')}.` : undefined,
    );
  }

  if (others.length > 0) {
    const same = [found, ...others];

    throw new InputValidationError(
      `Hay ${same.length} ítems guardados que se llaman "${found.descripcion}".`,
      { items: same.map(({ alias, descripcion, id }) => ({ alias: alias ?? null, descripcion, id })) },
      `Usá su alias o su id: ${same.map(({ alias, id }) => commandSafeAlias(alias) ?? id).join(', ')}.`,
    );
  }

  return found;
}
