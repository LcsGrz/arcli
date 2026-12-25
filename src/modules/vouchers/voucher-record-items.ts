import { z } from 'zod';

import { defined } from '../../lib/objects/defined';
import type { BillingItem } from '../billing/billing.items';

import { itemAmount } from './voucher-item';
import { fromDecimalText, toSixDecimals } from './voucher-record.values';
import type { RecordItem, VoucherRecord } from './voucher-record-store';

/*
 * Los ítems de un A, B o C, que solo tiene ARCLI: van en la tabla de los de la E con `enviadoAArca: false`, con el precio
 * como se escribió (IVA incluido). La unidad es un texto y la columna guarda un código de ARCA: va en `extras`, en
 * `arcli.items`, con la posición de su ítem.
 */

const EXTRAS_KEY = 'arcli.items';

export const billingRecordItems = (items: readonly BillingItem[]): RecordItem[] =>
  items.map((item) =>
    defined({
      cantidad: toSixDecimals(item.quantity),
      codigo: item.code,
      descripcion: item.description,
      enviadoAArca: false,
      precioUnitario: toSixDecimals(item.unitPrice),
      total: toSixDecimals(itemAmount(item).toNumber()),
    }),
  );

export function itemExtras(items: readonly BillingItem[] = []): Record<string, unknown> {
  const unidades = Object.fromEntries(items.flatMap(({ unit }, index) => (unit ? [[String(index), unit]] : [])));

  return Object.keys(unidades).length > 0 ? { [EXTRAS_KEY]: { unidades } } : {};
}

/** `extras` es JSON libre: sin la forma esperada, los ítems van sin su unidad. */
const extrasSchema = z.object({
  [EXTRAS_KEY]: z
    .object({ unidades: z.record(z.string(), z.string()) })
    .optional()
    .catch(undefined),
});

/** Los ítems guardados, para rehacer el PDF; `undefined` si no tiene o si a alguno le falta un dato. */
export function billingItemsOf(record: Pick<VoucherRecord, 'extras' | 'items'>): BillingItem[] | undefined {
  const units = extrasSchema.parse(record.extras ?? {})[EXTRAS_KEY]?.unidades ?? {};
  const items = (record.items ?? []).flatMap((item, index) => {
    const quantity = fromDecimalText(item.cantidad);
    const unitPrice = fromDecimalText(item.precioUnitario);

    return item.enviadoAArca || !item.descripcion || quantity === undefined || unitPrice === undefined
      ? []
      : [defined({ code: item.codigo, description: item.descripcion, quantity, unit: units[index], unitPrice })];
  });

  return items.length > 0 && items.length === record.items?.length ? items : undefined;
}
