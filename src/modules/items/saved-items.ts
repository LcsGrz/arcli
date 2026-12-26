import { InputValidationError } from '../../lib/errors/app-error';
import { isSameCurrency } from '../catalog/currency-codes';
import { formatCurrencyLabel } from '../catalog/labels';
import { DEFAULT_UNIT } from '../catalog/units';
import type { VoucherItemInput } from '../vouchers/voucher-item';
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

/** El precio guardado no se convierte: tiene que estar en la moneda del comprobante, ya resuelta. */
export function assertSavedItemCurrencies(items: readonly VoucherItemInput[] | undefined, currency: string): void {
  for (const { description, quantity, savedItem } of items ?? []) {
    const stored = savedItem?.storedPrice;

    if (stored && !isSameCurrency(stored.currency, currency)) {
      const wanted = formatCurrencyLabel(currency);

      throw new InputValidationError(
        `El ítem "${description}" tiene el precio en ${formatCurrencyLabel(stored.currency)} y el comprobante va en ${wanted}: ARCLI no lo convierte.`,
        { campo: 'items' },
        `Escribí el precio en ${wanted}, solo para este comprobante: \`--item "@${stored.ref}|${String(quantity).replace('.', ',')}|<precio>"\` ("precioUnitario" en \`--cargar\`).`,
      );
    }
  }
}
