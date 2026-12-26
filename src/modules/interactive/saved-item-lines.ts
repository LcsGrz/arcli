import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { sameSearch } from '../../lib/text/search';
import { isSameCurrency } from '../catalog/currency-codes';
import { formatCurrencyLabel } from '../catalog/labels';
import type { ItemInput } from '../items/item-actions';
import { findItem, normalizeItem } from '../items/item-rules';
import type { StoredItem } from '../items/item-store';
import { hasOtherCurrencyPrice, voucherItemsOf } from '../items/saved-items';
import type { VoucherItemInput } from '../vouchers/voucher-item';

/*
 * Los ítems guardados al cargar un comprobante en el asistente: cuáles se ofrecen, el renglón que sale de uno, cuándo
 * deja de ser ese ítem y cómo se guarda uno escrito. `unitKey` es la unidad de un renglón como la compara su familia (el
 * texto en A, B y C; el código de ARCA en la E).
 */

type UnitKey<T> = (item: T) => number | string;

/** Los que se ofrecen (en la moneda del comprobante) y cuántos quedan afuera por ser de otra. */
export function savedItemsFor(
  stored: readonly StoredItem[],
  currency: string,
): { readonly hidden: number; readonly shown: readonly StoredItem[] } {
  const shown = stored.filter(({ moneda }) => isSameCurrency(moneda, currency));

  return { hidden: stored.length - shown.length, shown };
}

/** Cómo lo nombra el comando equivalente: su alias o su descripción si es solo suya; si no, el id. */
function commandRefOf({ alias, descripcion, id }: StoredItem, stored: readonly StoredItem[]): string {
  if (alias !== undefined) {
    return alias;
  }

  try {
    return findItem(stored, descripcion).id === id ? descripcion : id;
  } catch {
    return id;
  }
}

/** El renglón de un ítem elegido, con el mismo armado que `--item "@…"`. La cantidad la pone quien pregunta. */
export function lineFromSaved(item: StoredItem, stored: readonly StoredItem[]): VoucherItemInput {
  const ref = commandRefOf(item, stored);
  const [line] = voucherItemsOf([{ cantidad: 1, item: ref }], stored);

  if (!line?.savedItem) {
    throw new Error(`El ítem "${ref}" no dio su renglón.`);
  }

  return { ...line, savedItem: { ...line.savedItem, commandRef: ref } };
}

/**
 * El renglón vuelto a preguntar: cambiar la cantidad o el precio conserva el vínculo (con otro precio, ya no el
 * guardado); cambiar la descripción o la unidad lo vuelve un ítem escrito.
 */
export function relinkedLine<T extends VoucherItemInput>(built: T, start: T | undefined, currency: string): T {
  const link = start?.savedItem;

  // Lo armado de lo escrito no trae vínculo.
  // Cada familia deja la unidad como estaba si no se cambió.
  if (!start || !link || built.description !== start.description || built.unit !== start.unit) {
    return built;
  }

  const keepsStored = built.unitPrice === start.unitPrice && !hasOtherCurrencyPrice(start, currency);

  return { ...built, savedItem: keepsStored ? link : { commandRef: link.commandRef, id: link.id } };
}

/** Un renglón escrito como se guarda para la próxima: sin nombre corto, en la moneda del comprobante. */
export function itemInputOf(
  { code, description, unitPrice }: VoucherItemInput,
  { currency, unit }: { readonly currency: string; readonly unit: string },
): ItemInput {
  return {
    codigo: code,
    descripcion: description,
    moneda: currency,
    precio: formatArgentineAmountInput(unitPrice),
    unidad: unit,
  };
}

/**
 * El ya guardado con la misma descripción y moneda que un renglón escrito, para no crear otro (dos iguales dejan
 * `--item "@…"` sin saber cuál es). `same` dice si además coinciden precio, unidad y código.
 */
export function savedTwin(
  stored: readonly StoredItem[],
  { code, description, unitPrice }: VoucherItemInput,
  { currency, unit }: { readonly currency: string; readonly unit: string },
): { readonly item: StoredItem; readonly same: boolean } | undefined {
  const typed = normalizeItem({
    codigo: code,
    descripcion: description,
    moneda: currency,
    precio: unitPrice,
    unidad: unit,
  });
  const named = stored.filter(
    ({ descripcion, moneda }) => sameSearch(descripcion, typed.descripcion) && isSameCurrency(moneda, typed.moneda),
  );
  const equal = named.find(
    ({ codigo, precio, unidad }) => precio === typed.precio && unidad === typed.unidad && codigo === typed.codigo,
  );
  const item = equal ?? named[0];

  return item && { item, same: equal !== undefined };
}

/**
 * El renglón recién guardado, ya vinculado a su ítem: lo que se emite no cambia. El comando equivalente lo nombra con
 * `@` solo si lo guardado dice lo mismo (una unidad "kilos" se guarda "kg").
 */
export function linkedToSaved<T extends VoucherItemInput>(
  line: T,
  saved: StoredItem,
  options: {
    readonly fromSaved: (line: VoucherItemInput) => T;
    readonly stored: readonly StoredItem[];
    readonly unitKey: UnitKey<T>;
  },
): T {
  const { fromSaved, stored, unitKey } = options;
  const chosen = lineFromSaved(saved, stored);
  const twin = fromSaved(chosen);
  const same =
    twin.description === line.description &&
    (twin.code ?? '') === (line.code ?? '') &&
    twin.unitPrice === line.unitPrice &&
    unitKey(twin) === unitKey(line);
  const { commandRef, ...link } = chosen.savedItem ?? { id: saved.id };

  return { ...line, savedItem: { ...link, ...(same ? { commandRef } : {}) } };
}

/** Por qué no se puede confirmar un total con un precio guardado en otra moneda; sin ninguno, `undefined`. */
export function otherCurrencyPriceProblem(items: readonly VoucherItemInput[], currency: string): string | undefined {
  const item = items.find((line) => hasOtherCurrencyPrice(line, currency));
  const stored = item?.savedItem?.storedPrice;

  return item && stored
    ? `"${item.description}" tiene el precio guardado en ${formatCurrencyLabel(stored.currency)} y el comprobante va en ${formatCurrencyLabel(currency)}: modificalo y escribí el precio.`
    : undefined;
}
