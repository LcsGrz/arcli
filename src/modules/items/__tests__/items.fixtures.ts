import type { ItemData, StoredItem } from '../item-store';

/** Ítems ficticios para los tests de `arcli items`. */

export const itemData = (overrides: Partial<ItemData> = {}): ItemData => ({
  descripcion: 'Remera lisa',
  moneda: 'PES',
  precio: 15000,
  unidad: 'unidad',
  ...overrides,
});

let created = 0;

/** Un ítem ya guardado, con un id distinto cada vez. */
export function storedItem(overrides: Partial<StoredItem> = {}): StoredItem {
  created += 1;

  return {
    ...itemData(),
    createdAt: '2026-11-26T15:00:00.000Z',
    id: `00000000-0000-4000-8000-${String(created).padStart(12, '0')}`,
    updatedAt: '2026-11-26T15:00:00.000Z',
    ...overrides,
  };
}
