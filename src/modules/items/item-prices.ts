import Big from 'big.js';
import { createHash } from 'node:crypto';

import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { problemOf } from '../../lib/errors/problem-of';
import { AMOUNT_DECIMALS, amountFlagReason, parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { ARCA_LOCAL_CURRENCY_CODE, toIsoCurrencyCode } from '../catalog/currency-codes';

import { assertItemPrice, findItem, parseItemCurrency } from './item-rules';
import type { StoredItem } from './item-store';

/** `arcli items aumentar` y `reducir`: qué ítems cambian y a qué precio. Solo la cuenta: no guarda nada. */

export type PriceDirection = 'aumentar' | 'reducir';

export interface ItemPricesRequest {
  /** Sin `refs`, los de esta moneda; sin indicar, pesos. */
  readonly currency?: string;
  readonly direction: PriceDirection;
  readonly percentage: string;
  /** Los ítems a cambiar, como en `<item>`; vacío, todos los de una moneda. */
  readonly refs: readonly string[];
  readonly rounding?: string;
}

export interface ItemPriceChange {
  readonly item: StoredItem;
  readonly newPrice: number;
}

export interface ItemPricesPlan {
  readonly changes: readonly ItemPriceChange[];
  readonly direction: PriceDirection;
  /** Sin nombrar ítems, cuántos quedan igual por ser de otra moneda. */
  readonly otherCurrencies: ReadonlyArray<{ readonly count: number; readonly currency: string }>;
  readonly percentage: number;
  readonly rounding?: number;
}

/** El centavo: a qué se redondea sin `--redondear`. */
const CENT = 0.01;

/**
 * El precio con `percentage` más (o menos, si es negativo), al múltiplo de `rounding` más cercano; la mitad, para
 * arriba. La cuenta es decimal: 1,10 más 10 % es 1,21.
 *
 * @internal Exportado para los tests: lo usa `planItemPrices`.
 */
export function changePrice(price: number, percentage: number, rounding = CENT): number {
  return new Big(price)
    .times(new Big(100).plus(percentage))
    .div(new Big(100).times(rounding))
    .round(0, Big.roundHalfUp)
    .times(rounding)
    .toNumber();
}

function parsePositive(subject: string, raw: string): number {
  const parsed = parseArgentineAmount(raw, { maxDecimals: AMOUNT_DECIMALS });

  if (!parsed.ok) {
    throw new InputValidationError(describeInvalidInput(subject, amountFlagReason(parsed.reason), raw.trim()));
  }

  return parsed.value;
}

function parsePercentage(raw: string, direction: PriceDirection): number {
  // `8,3%` se lee igual que `8,3`.
  const percentage = parsePositive('El porcentaje', raw.trim().replace(/\s*%$/, ''));

  if (direction === 'reducir' && percentage >= 100) {
    throw new InputValidationError(
      describeInvalidInput('El porcentaje', 'para reducir tiene que ser menor a 100', raw.trim()),
    );
  }

  return percentage;
}

export const percentageProblem = (raw: string, direction: PriceDirection): string | true =>
  problemOf(() => parsePercentage(raw, direction));

export const roundingProblem = (raw: string): string | true => problemOf(() => parsePositive('El redondeo', raw));

/** Cuántos ítems hay de cada moneda, en ISO y en el orden en que aparecen. */
export function countByCurrency(items: readonly StoredItem[]): ItemPricesPlan['otherCurrencies'] {
  return [...Map.groupBy(items, ({ moneda }) => toIsoCurrencyCode(moneda))].map(([currency, { length }]) => ({
    count: length,
    currency,
  }));
}

/** Los ítems que cambian: los nombrados (uno repetido, una vez) o todos los de la moneda. */
function selectItems(
  items: readonly StoredItem[],
  { currency, refs }: Pick<ItemPricesRequest, 'currency' | 'refs'>,
): Pick<ItemPricesPlan, 'otherCurrencies'> & { readonly selected: readonly StoredItem[] } {
  if (refs.length > 0) {
    if (currency !== undefined) {
      throw new InputValidationError(
        '`--moneda` elige todos los ítems de una moneda: no va junto con los nombres de los ítems.',
      );
    }

    return { otherCurrencies: [], selected: [...new Set(refs.map((ref) => findItem(items, ref)))] };
  }

  const wanted = parseItemCurrency(currency ?? ARCA_LOCAL_CURRENCY_CODE);
  const selected = items.filter(({ moneda }) => moneda === wanted);
  const otherCurrencies = countByCurrency(items.filter(({ moneda }) => moneda !== wanted));

  if (items.length === 0) {
    throw new InputValidationError(
      'Todavía no guardaste ítems.',
      undefined,
      'Agregá uno con `arcli items agregar "Remera lisa" --precio 15000`.',
    );
  }

  if (selected.length === 0) {
    throw new InputValidationError(
      `No hay ítems guardados en ${toIsoCurrencyCode(wanted)}.`,
      undefined,
      `Tenés en ${joinWithAnd(otherCurrencies.map((other) => other.currency))}: elegí la moneda con \`--moneda\`.`,
    );
  }

  return { otherCurrencies, selected };
}

/** Los precios nuevos, sin guardarlos. Si uno mayor a 0 queda en 0, error: no se cambia ninguno. */
export function planItemPrices(items: readonly StoredItem[], request: ItemPricesRequest): ItemPricesPlan {
  const { direction } = request;
  const percentage = parsePercentage(request.percentage, direction);
  const rounding = request.rounding === undefined ? undefined : parsePositive('`--redondear`', request.rounding);
  const { otherCurrencies, selected } = selectItems(items, request);
  const changes = selected.map((item) => ({
    item,
    newPrice: changePrice(item.precio, direction === 'reducir' ? -percentage : percentage, rounding),
  }));
  const zeroed = changes.filter(({ item, newPrice }) => newPrice === 0 && item.precio > 0);

  if (zeroed.length > 0) {
    throw new InputValidationError(
      `${zeroed.length === 1 ? 'Quedaría' : 'Quedarían'} en 0 ${joinWithAnd(zeroed.map(({ item }) => `"${item.descripcion}"`))}: no se cambió ningún precio.`,
      undefined,
      rounding === undefined ? 'Usá un porcentaje menor.' : 'Usá un redondeo más chico.',
    );
  }

  changes.forEach(({ item, newPrice }) => assertItemPrice(item.descripcion, newPrice));

  if (changes.every(({ item, newPrice }) => newPrice === item.precio)) {
    throw new InputValidationError(
      'Con ese porcentaje no cambia ningún precio.',
      undefined,
      rounding === undefined ? undefined : 'Usá un redondeo más chico.',
    );
  }

  return { changes, direction, otherCurrencies, percentage, ...(rounding === undefined ? {} : { rounding }) };
}

/**
 * La huella de lo que muestra un plan: qué ítems, en qué versión y a qué precio. Si después da otra, alguno cambió.
 */
export const itemPricesFingerprint = ({ changes }: ItemPricesPlan): string =>
  createHash('sha256')
    .update(JSON.stringify(changes.map(({ item, newPrice }) => [item.id, item.updatedAt, newPrice])))
    .digest('hex');
