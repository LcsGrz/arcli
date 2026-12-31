import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { problemOf } from '../../lib/errors/problem-of';
import { amountFlagReason, parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import { defined } from '../../lib/objects/defined';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { DEFAULT_UNIT } from '../catalog/units';

import { itemNotFoundError, itemPricesChangedError } from './item-errors';
import type { ItemPricesPlan } from './item-prices';
import { findItem, normalizeItem } from './item-rules';
import type { ItemChanges, ItemData, ItemStore, StoredItem } from './item-store';

/**
 * Los casos de uso de `arcli items` que guardan. Reciben el puerto ya armado; no saben de flags ni de terminal. Lo que
 * solo mira está en item-rules.ts (`findItem`, `searchItems`) e item-prices.ts (`planItemPrices`).
 */

/** Lo escrito, sin interpretar: el precio como en Argentina (`15.000`, `1.500,50`). */
export interface ItemInput {
  readonly alias?: string;
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly moneda?: string;
  readonly precio?: string;
  readonly unidad?: string;
}

/** Los datos que se pueden vaciar al editar. */
export const CLEARABLE_ITEM_FIELDS = ['alias', 'codigo'] as const satisfies ReadonlyArray<keyof ItemData>;

export type ClearableItemField = (typeof CLEARABLE_ITEM_FIELDS)[number];

function parsePrice(raw: string): number {
  const parsed = parseArgentineAmount(raw, { allowZero: true });

  if (!parsed.ok) {
    throw new InputValidationError(describeInvalidInput('El precio', amountFlagReason(parsed.reason), raw.trim()));
  }

  return parsed.value;
}

/**
 * El motivo por el que un dato escrito no vale, con las mismas reglas que al guardar, o `true`. Para preguntar de nuevo
 * sin perder lo respondido; el alias repetido lo dice el store.
 */
export function itemInputProblem(input: ItemInput): string | true {
  return problemOf(() => {
    const { precio, ...rest } = input;

    normalizeItem({
      descripcion: 'Ítem',
      moneda: ARCA_LOCAL_CURRENCY_CODE,
      unidad: DEFAULT_UNIT,
      ...rest,
      precio: precio === undefined ? 0 : parsePrice(precio),
    });
  });
}

/** Un ítem nuevo, como se va a guardar: sin moneda, pesos; sin unidad, `unidad`. */
export function parseNewItem({
  descripcion = '',
  moneda = ARCA_LOCAL_CURRENCY_CODE,
  precio,
  unidad = DEFAULT_UNIT,
  ...rest
}: ItemInput): ItemData {
  if (precio === undefined) {
    throw new InputValidationError('Falta el precio del ítem: pasalo con `--precio`.');
  }

  return normalizeItem({ ...rest, descripcion, moneda, precio: parsePrice(precio), unidad });
}

/** `items agregar`. */
export const addItem = async (store: ItemStore, input: ItemInput): Promise<StoredItem> =>
  store.create(parseNewItem(input));

/** Lo que cambia de un ítem: solo lo que se pasó; `clear` vacía. */
export function parseItemChanges(
  { precio, ...input }: ItemInput,
  clear: readonly ClearableItemField[] = [],
): ItemChanges {
  const both = clear.find((field) => input[field] !== undefined);

  if (both !== undefined) {
    throw new InputValidationError(`\`--sin-${both}\` y \`--${both}\` juntos no: o se cambia o se vacía.`);
  }

  const changes: ItemChanges = defined({
    ...input,
    ...Object.fromEntries(clear.map((field) => [field, null])),
    precio: precio === undefined ? undefined : parsePrice(precio),
  });

  if (Object.keys(changes).length === 0) {
    throw new InputValidationError(
      'No hay nada para cambiar.',
      undefined,
      'Pasá el dato nuevo (`--precio`, `--descripcion`, `--unidad`…) o uno para vaciar (`--sin-alias`, `--sin-codigo`).',
    );
  }

  return changes;
}

/**
 * `items editar`. Si otro ARCLI lo cambió en el medio, `ITEM_CHANGED`: desde que se leyó acá o, con
 * `expectedUpdatedAt`, desde que lo vio quien lo cambia.
 */
export async function editItem(
  store: ItemStore,
  ref: string,
  input: ItemInput,
  clear?: readonly ClearableItemField[],
  expectedUpdatedAt?: string,
): Promise<StoredItem> {
  const changes = parseItemChanges(input, clear);
  const { id, updatedAt } = findItem(await store.list(), ref);
  const [updated] = await store.update([{ changes, expectedUpdatedAt: expectedUpdatedAt ?? updatedAt, id }]);

  if (updated === undefined) {
    throw itemNotFoundError(ref);
  }

  return updated;
}

/**
 * Guarda los precios del plan que se mostró, todos o ninguno. Si otro ARCLI cambió o eliminó uno desde entonces, no se
 * guarda nada (`ITEM_CHANGED`): también cuenta uno que queda igual, que se controla pero no se escribe. Los devuelve en
 * el orden del plan.
 */
export async function saveItemPrices(store: ItemStore, { changes }: ItemPricesPlan): Promise<readonly StoredItem[]> {
  try {
    return await store.update(
      changes.map(({ item, newPrice }) => ({
        changes: newPrice === item.precio ? {} : { precio: newPrice },
        expectedUpdatedAt: item.updatedAt,
        id: item.id,
      })),
    );
  } catch (error) {
    const changed = error instanceof AppError && ['ITEM_CHANGED', 'ITEM_NOT_FOUND'].includes(error.code);

    throw changed ? itemPricesChangedError(error) : error;
  }
}
