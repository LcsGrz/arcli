import { InputValidationError } from '../../lib/errors/app-error';
import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { isSameCurrency } from '../catalog/currency-codes';
import { formatCurrencyLabel } from '../catalog/labels';
import { DEFAULT_UNIT } from '../catalog/units';
import { formatItemArgument, type VoucherItemInput } from '../vouchers/voucher-item';
import {
  isSavedItemJson,
  itemsFromJson,
  type SavedItemJson,
  type WrittenItemJson,
} from '../vouchers/voucher-item.json-input';

import { findItem, withoutItemMark } from './item-rules';
import type { StoredItem } from './item-store';

/**
 * Facturar con ítems guardados: `--item "@remera|2"` o `{ "item": "remera", "cantidad": 2 }` en `items` de `--cargar`,
 * en A, B, C, FCE, recibos, notas y la E. Al armar la entrada se reemplazan por el ítem completo; lo que sigue recibe uno
 * como cualquiera, con el vínculo (`savedItem`) para el último uso y, en la E, la unidad que ARCA no tiene.
 */

interface WithItems {
  readonly items?: readonly WrittenItemJson[];
}

/** Si lo escrito nombra un ítem guardado: en los flags o, sin `--item`, en algún comprobante de `--cargar` (sin validar). */
function namesSavedItems(flags: WithItems, source: unknown): boolean {
  const vouchers: readonly unknown[] = flags.items ? [flags] : Array.isArray(source) ? source : [source];

  return vouchers.some(
    (voucher) =>
      typeof voucher === 'object' &&
      voucher !== null &&
      'items' in voucher &&
      Array.isArray(voucher.items) &&
      voucher.items.some(isSavedItemJson),
  );
}

/**
 * Los ítems guardados que hacen falta para armar la entrada, leídos una vez para todo el lote. Si lo escrito no nombra
 * ninguno, `undefined` y no abre la base.
 */
export async function lookupSavedItems(options: {
  readonly flags: WithItems;
  readonly list?: () => Promise<readonly StoredItem[]>;
  readonly source: unknown;
}): Promise<readonly StoredItem[] | undefined> {
  return namesSavedItems(options.flags, options.source) ? options.list?.() : undefined;
}

function savedVoucherItem(
  { cantidad, item: ref, precioUnitario }: SavedItemJson,
  stored: readonly StoredItem[],
): VoucherItemInput {
  const { codigo, descripcion, id, moneda, precio, unidad } = findItem(stored, ref);

  return {
    code: codigo,
    description: descripcion,
    quantity: cantidad,
    savedItem: {
      id,
      // El precio escrito es el del comprobante: la moneda del guardado no cuenta.
      ...(precioUnitario === undefined ? { storedPrice: { currency: moneda, ref: withoutItemMark(ref) } } : {}),
    },
    unit: unidad === DEFAULT_UNIT ? undefined : unidad,
    unitPrice: precioUnitario ?? precio,
  };
}

/** Los ítems escritos, con los guardados ya completos. Uno que no está o que se repite, el error de `findItem`. */
export function voucherItemsOf(
  items: readonly WrittenItemJson[],
  stored: readonly StoredItem[] | undefined,
): VoucherItemInput[] {
  return items.flatMap((item) => {
    if (!isSavedItemJson(item)) {
      return itemsFromJson([item]);
    }

    if (stored === undefined) {
      throw new Error(`El ítem "${item.item}" no se buscó antes de armar la entrada (lookupSavedItems).`);
    }

    return [savedVoucherItem(item, stored)];
  });
}

/** `@remera|2`, o `@remera|2|18000` con otro precio: un ítem guardado como se escribe en `--item`. */
const itemReference = (ref: string, quantity: number, price?: string): string =>
  [`@${withoutItemMark(ref)}`, formatArgentineAmountInput(quantity), ...(price === undefined ? [] : [price])].join('|');

/** Un renglón de `items` como se escribe en `--item`. */
export const writtenItemArgument = (item: WrittenItemJson): string =>
  isSavedItemJson(item)
    ? itemReference(
        item.item,
        item.cantidad,
        item.precioUnitario === undefined ? undefined : formatArgentineAmountInput(item.precioUnitario),
      )
    : itemsFromJson([item]).map(formatItemArgument).join('');

/** Cómo escribir otro precio para un ítem guardado, solo en ese comprobante. */
const writtenPriceExample = (ref: string, quantity: number): string =>
  `\`--item "${itemReference(ref, quantity, '<precio>')}"\` ("precioUnitario" en \`--cargar\`)`;

/** Si el renglón lleva el precio guardado y es de otra moneda que `currency`: no se convierte. */
export function hasOtherCurrencyPrice({ savedItem }: Pick<VoucherItemInput, 'savedItem'>, currency: string): boolean {
  const stored = savedItem?.storedPrice;

  return stored !== undefined && !isSameCurrency(stored.currency, currency);
}

/** El precio guardado no se convierte: tiene que estar en la moneda del comprobante, ya resuelta. */
export function assertSavedItemCurrencies(items: readonly VoucherItemInput[] | undefined, currency: string): void {
  for (const item of items ?? []) {
    const { description, quantity, savedItem } = item;
    const stored = savedItem?.storedPrice;

    if (stored && hasOtherCurrencyPrice(item, currency)) {
      const wanted = formatCurrencyLabel(currency);

      throw new InputValidationError(
        `El ítem "${description}" tiene el precio en ${formatCurrencyLabel(stored.currency)} y el comprobante va en ${wanted}: ARCLI no lo convierte.`,
        { campo: 'items' },
        `Escribí el precio en ${wanted}, solo para este comprobante: ${writtenPriceExample(stored.ref, quantity)}.`,
      );
    }
  }
}

/**
 * Por qué no se deja pendiente una nota con un precio guardado si no se sabe en qué moneda va: al reintentarla no
 * quedaría con qué comparar la del guardado, y saldría ese número en otra. `undefined` si ninguno lleva el guardado.
 */
export function savedPriceNotLeft(items: readonly VoucherItemInput[] | undefined): string | undefined {
  for (const { description, quantity, savedItem } of items ?? []) {
    const stored = savedItem?.storedPrice;

    if (stored) {
      return `No quedó pendiente: ARCA no llegó a decir en qué moneda está el comprobante asociado, y el ítem "${description}" tiene el precio guardado en ${formatCurrencyLabel(stored.currency)}. Para dejarlo pendiente, escribí la moneda con \`--moneda\` ("codigoMoneda" en \`--cargar\`) o el precio: ${writtenPriceExample(stored.ref, quantity)}.`;
    }
  }

  return undefined;
}
