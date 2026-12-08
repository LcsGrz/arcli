import { describe, expect, it } from 'vitest';

import { memoryVoucherRecordStore, storedRecord } from '../../../testing/voucher-record-stores';

import { NOW, openStore, temporaryDataDirectory, voucherRecord } from './local-data.fixtures';

/*
 * La base en memoria contesta las lecturas del Libro IVA Digital como el adaptador de SQLite: los tests del comando
 * la usan en su lugar, así que una diferencia escondería un error. Los mismos comprobantes en las dos.
 */

const RECORDS = [
  [6, 3, 1, '2026-10-02'],
  [6, 3, 3, '2026-10-31'],
  [6, 3, 2, '2026-10-20'],
  [6, 3, 10, '2026-11-05'],
  [6, 3, 4, '2026-11-01'],
  [6, 3, 12, '2026-12-01'],
  [6, 3, 11, '2026-11-30'],
  [1, 2, 8, '2026-11-10'],
  [6, 10, 1, '2026-12-02'],
  [11, 1, 9, '2026-10-01'],
  [11, 1, 10, '2026-12-15'],
] as const;

const records = RECORDS.map(([tipo, puntoVenta, numero, fecha], index) =>
  voucherRecord({ cae: String(76_000_000_000_000 + index), fecha, numero, puntoVenta, tipo }),
);

async function both() {
  const sqlite = openStore(temporaryDataDirectory());

  await sqlite.saveAll(records);

  return { memory: memoryVoucherRecordStore(records.map((record) => storedRecord(record, NOW))), sqlite };
}

describe('memoryVoucherRecordStore: las lecturas del Libro IVA como el adaptador', () => {
  it('findByPeriod trae los mismos, en el mismo orden', async () => {
    const { memory, sqlite } = await both();
    const numbers = async (store: typeof memory | typeof sqlite) =>
      (await store.findByPeriod('2026-11-01', '2026-11-30')).map(({ cae }) => cae);

    expect(await numbers(memory)).toEqual(await numbers(sqlite));
    expect(await numbers(memory)).toHaveLength(4);
  });

  it('findPeriodBoundaries da los mismos vecinos', async () => {
    const { memory, sqlite } = await both();
    const expected = await sqlite.findPeriodBoundaries('2026-11-01', '2026-11-30');

    expect(await memory.findPeriodBoundaries('2026-11-01', '2026-11-30')).toEqual(expected);
    expect(expected).toHaveLength(4);
  });

  it('lastNumbers devuelve lo que pasa el test', async () => {
    const lastNumbers = [{ consultadoEl: NOW, numero: 12, puntoVenta: 3, tipo: 6 }];

    await expect(memoryVoucherRecordStore([], {}, lastNumbers).lastNumbers()).resolves.toEqual(lastNumbers);
  });
});
