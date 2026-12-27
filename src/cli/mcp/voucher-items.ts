import { z } from 'zod';

import { parseBillingItems } from '../../modules/billing/billing.items';
import { PDF_DESCRIPTION_MAX } from '../../modules/billing/pdf-description';
import { toIsoCurrencyCode } from '../../modules/catalog/currency-codes';
import { describeBillingItem } from '../../modules/interactive/billing-items';
import { lookupSavedItems, voucherItemsOf } from '../../modules/items/saved-items';
import type { VoucherItemInput } from '../../modules/vouchers/voucher-item';
import {
  isSavedItemJson,
  itemJsonSchema,
  savedItemJsonSchema,
  writtenItemSchema,
} from '../../modules/vouchers/voucher-item.json-input';

import { itemRef, readSavedItems } from './mcp-item-tools';
import { type ChangeRow, lineText, type ReadArcli, row } from './mcp-tool';
import type { VoucherInput } from './voucher-flags';

/* Los ítems de un comprobante que pide la IA: cómo se escriben, cuáles se muestran y con qué precio se emiten. */

const writtenItem = itemJsonSchema.extend({
  codigo: lineText(50).optional(),
  descripcion: lineText(PDF_DESCRIPTION_MAX),
  unidad: z.union([lineText(50), z.number()]).optional(),
});

const savedItem = savedItemJsonSchema.extend({ item: itemRef });

/** Como en `--cargar`. El programa de IA ve las dos formas: la transformación sola no dice ninguna. */
export const voucherItem = writtenItemSchema(writtenItem, savedItem).meta({
  anyOf: [writtenItem, savedItem].map((schema) => {
    const shape = z.toJSONSchema(schema);

    // Es de un esquema suelto: adentro de otro no va.
    delete shape.$schema;

    return shape;
  }),
});

/**
 * Los ítems del comprobante, para el cuadro, y el comprobante con ellos fijos: de uno guardado, su id y, con `fixesPrices`,
 * el precio que se va a ver. Así todo lo que sigue, hasta emitir, va con ese precio aunque el guardado cambie.
 */
export async function withShownItems(
  comprobante: VoucherInput,
  read: ReadArcli,
  { fixesPrices }: { readonly fixesPrices: boolean },
): Promise<{ readonly items: readonly VoucherItemInput[]; readonly voucher: VoucherInput }> {
  const { items: written } = comprobante;

  if (!written) {
    return { items: [], voucher: comprobante };
  }

  const stored = await lookupSavedItems({
    flags: { items: written },
    list: () => readSavedItems(read),
    source: undefined,
  });
  const items = voucherItemsOf(written, stored);

  return {
    items,
    voucher: {
      ...comprobante,
      items: written.map((item, index) => {
        const shown = items[index];

        return isSavedItemJson(item) && shown?.savedItem
          ? { ...item, item: shown.savedItem.id, ...(fixesPrices ? { precioUnitario: shown.unitPrice } : {}) }
          : item;
      }),
    },
  };
}

/** Un renglón del cuadro por ítem: "Ítem 1: Remera, 2 x $ 15.000 = $ 30.000". */
export function itemRows(items: readonly VoucherItemInput[], currency: string): ChangeRow[] {
  return parseBillingItems(items).flatMap((item, index) => {
    const { detail, title, total } = describeBillingItem(item, toIsoCurrencyCode(currency));

    return row(`Ítem ${index + 1}`, `${title}, ${detail} = ${total}`);
  });
}
