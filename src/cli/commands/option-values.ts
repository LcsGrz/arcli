import type { VoucherItemInput } from '../../modules/vouchers/voucher-item';
import {
  isSavedItemJson,
  itemsToJson,
  type SavedItemJson,
  type WrittenItemJson,
} from '../../modules/vouchers/voucher-item.json-input';

/** Los valores de commander, sin tipo. */
export type OptionValues = Record<string, unknown>;

export function pickString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === 'string');
}

export function pickNumber(...values: unknown[]): number | undefined {
  return values.find((value): value is number => typeof value === 'number');
}

/** `true` si se escribió; `undefined` si no, para que decida el archivo. */
export function pickSwitch(value: unknown): true | undefined {
  return value === true ? true : undefined;
}

/** Un flag con valor opcional (`--guardar-cliente [alias]`): `true` sin valor, el texto con valor, o `undefined`. */
export function pickSwitchOrString(value: unknown): string | true | undefined {
  return pickSwitch(value) ?? pickString(value);
}

/** Los `--item` escritos, con las claves de `items` de `--cargar`. */
export function pickItems(value: unknown): WrittenItemJson[] | undefined {
  return Array.isArray(value) && value.length > 0
    ? (value as Array<SavedItemJson | VoucherItemInput>).flatMap<WrittenItemJson>((item) =>
        isSavedItemJson(item) ? item : itemsToJson([item]),
      )
    : undefined;
}
