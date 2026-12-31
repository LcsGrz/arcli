import type { VoucherItemInput } from '../vouchers/voucher-item';

import type { ItemStore } from './item-store';

/**
 * Anota el último uso de los ítems guardados de un comprobante, en una sola escritura, después del CAE. Como
 * `markSavedClientUse`: nunca tira, devuelve el error para avisarlo sin cambiar la emisión.
 */
export async function markSavedItemsUse(
  store: Pick<ItemStore, 'touch'> | undefined,
  items: ReadonlyArray<Pick<VoucherItemInput, 'savedItem'>> | undefined,
  cae: string | null | undefined,
): Promise<unknown> {
  const ids = [...new Set((items ?? []).flatMap(({ savedItem }) => (savedItem ? [savedItem.id] : [])))];

  if (!store || !cae || ids.length === 0) {
    return undefined;
  }

  try {
    await store.touch(ids);

    return undefined;
  } catch (error) {
    return error ?? new Error('No se pudo anotar el último uso.');
  }
}
