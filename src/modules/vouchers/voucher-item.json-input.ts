import { z } from 'zod';

import { expecting } from '../../lib/json/json-input-issues';
import { defined } from '../../lib/objects/defined';
import { joinWithAnd } from '../../lib/text/join-with-and';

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

export type ItemJson = z.infer<typeof itemJsonSchema>;

/** Un renglón que nombra un ítem guardado (`arcli items`). Con `precioUnitario`, ese precio en lugar del guardado. */
export const savedItemJsonSchema = z
  .object({
    cantidad: z.number(),
    item: z.string(),
    precioUnitario: z.number().optional(),
  })
  .strict();

export type SavedItemJson = z.infer<typeof savedItemJsonSchema>;

/** Un renglón como se escribe: entero o uno guardado. */
export type WrittenItemJson = ItemJson | SavedItemJson;

/** Las claves de un renglón, para sugerir la que se quiso escribir. */
export const ITEM_JSON_KEYS: readonly string[] = [...Object.keys(itemJsonSchema.shape), 'item'];

/** Lo que sale del ítem guardado: escrito con `item` serían dos ítems. */
const FROM_SAVED_ITEM = ['descripcion', 'unidad', 'codigo'] as const;

export const isSavedItemJson = (item: unknown): item is SavedItemJson =>
  typeof item === 'object' && item !== null && 'item' in item;

/** Un renglón entero o uno guardado. No es un `z.union`: así cada uno dice lo suyo y no que no es ninguno de los dos. */
export const writtenItemSchema = (
  whole: z.ZodType<ItemJson>,
  saved: z.ZodType<SavedItemJson>,
): z.ZodType<WrittenItemJson> =>
  z.unknown().transform((value, context): WrittenItemJson => {
    const isSaved = isSavedItemJson(value);
    const extra = isSaved ? FROM_SAVED_ITEM.filter((key) => key in value) : [];

    if (extra.length > 0) {
      context.addIssue({
        code: 'custom',
        message: `nombra un ítem guardado con "item" y trae ${joinWithAnd(extra.map((key) => `"${key}"`))}, que ya ${extra.length > 1 ? 'salen' : 'sale'} del guardado: dejá uno de los dos`,
      });

      return z.NEVER;
    }

    const result = (isSaved ? saved : whole).safeParse(value, { reportInput: true });

    if (!result.success) {
      // Tal cual, y no con `addIssue`: a una clave que falta le pondría el renglón entero como lo que llegó.
      for (const { input, ...issue } of result.error.issues) {
        if (issue.code === 'invalid_type') {
          context.issues.push({ ...issue, input });
        } else if (issue.code === 'unrecognized_keys') {
          context.issues.push({ ...issue, input: undefined });
        } else {
          context.issues.push({ code: 'custom', input, message: issue.message, path: issue.path });
        }
      }

      return z.NEVER;
    }

    return result.data;
  });

export const writtenItemJsonSchema = writtenItemSchema(itemJsonSchema, savedItemJsonSchema);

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
