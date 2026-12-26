import { expect, it, vi } from 'vitest';

import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { type BillingPreviewItem, withSavedWarnings } from '../../billing/billing.preview';
import { MemoryMonotributoStore } from '../../monotributo/monotributo.store';
import type { PendingStore } from '../../pending/pending-store';
import { billingResult } from '../../vouchers/__tests__/voucher-record.fixtures';
import { findSavedWarnings, type SavedWarnings } from '../saved-warnings';

/** Los avisos de lo guardado juntos: el del tope, en el primero; el de uno igual, en el que se repite. */

const findAlike = vi.fn<PendingStore['findAlike']>(() => Promise.reject(new Error('la base está tomada')));
const savedWarnings: SavedWarnings = (vouchers) =>
  findSavedWarnings({
    config: { monotributo: { tope: 1500 } },
    cuit: 20111111112,
    environment: 'produccion',
    now: new Date('2026-11-26T15:00:00Z'),
    openCategories: () => new MemoryMonotributoStore({}),
    pendings: { findAlike },
    records: memoryVoucherRecordStore(),
    vouchers,
  });

const item = (index: number, total: number): BillingPreviewItem => ({
  index,
  input: {} as BillingPreviewItem['input'],
  preview: billingResult({ CbteTipo: 11, ImpTotal: total }),
  warnings: ['propio'],
});

const LIMIT = expect.stringContaining('Pasa el tope');
const REPEATED = expect.stringContaining('El comprobante #1 de este lote es igual');
const shown = (items: readonly BillingPreviewItem[]) => items.map(({ warnings }) => warnings);

it('cada uno va en su comprobante y, si se edita el lote, se vuelven a calcular', async () => {
  const items = await withSavedWarnings([item(1, 1000), item(2, 1000)], savedWarnings);

  expect(shown(items)).toEqual([
    ['propio', LIMIT],
    ['propio', REPEATED],
  ]);
  expect(items.map(({ preview }) => preview.warnings)).toEqual(shown(items));

  const [first, second] = items as [BillingPreviewItem, BillingPreviewItem];

  // Se achica el segundo: ya no son iguales ni pasan el tope.
  expect(shown(await withSavedWarnings([first, { ...second, preview: item(2, 100).preview }], savedWarnings))).toEqual([
    ['propio'],
    ['propio'],
  ]);
});

it('de un lote, busca las programadas iguales en una sola lectura', async () => {
  findAlike.mockClear();
  await withSavedWarnings([item(1, 100), item(2, 200), item(3, 300)], savedWarnings);

  expect(findAlike).toHaveBeenCalledOnce();
  expect(findAlike.mock.lastCall?.[0].map(({ totalCentavos }) => totalCentavos)).toEqual([10_000, 20_000, 30_000]);
});
