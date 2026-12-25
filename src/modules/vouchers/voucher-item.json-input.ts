import { z } from 'zod';

import { expecting } from '../../lib/json/json-input-issues';
import { defined } from '../../lib/objects/defined';

import type { VoucherItemInput } from './voucher-item';

/** Un renglón de `items` en el JSON de `--cargar`, igual en A, B, C y E. */
export const itemJsonSchema = z
  .object({
    cantidad: z.number(),
    codigo: z.string().optional(),
    descripcion: z.string(),
    precioUnitario: z.number(),
    unidad: z.union([z.string(), z.number()], { error: expecting('un texto ("unidades") o un número (7)') }).optional(),
  })
  .strict();

type ItemJson = z.infer<typeof itemJsonSchema>;

export function itemsFromJson(items: readonly ItemJson[]): VoucherItemInput[] {
  return items.map((item) => ({
    code: item.codigo,
    description: item.descripcion,
    quantity: item.cantidad,
    unit: item.unidad,
    unitPrice: item.precioUnitario,
  }));
}

export function itemsToJson(items: readonly VoucherItemInput[]): ItemJson[] {
  return items.map((item) =>
    defined({
      cantidad: item.quantity,
      codigo: item.code,
      descripcion: item.description,
      precioUnitario: item.unitPrice,
      unidad: item.unit,
    }),
  );
}
