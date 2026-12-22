import { describe, expect, it } from 'vitest';

import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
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
  it('readPeriod trae los mismos comprobantes, en el mismo orden', async () => {
    const { memory, sqlite } = await both();
    const numbers = async (store: typeof memory | typeof sqlite) =>
      (await store.readPeriod('2026-11-01', '2026-11-30')).records.map(({ cae }) => cae);

    expect(await numbers(memory)).toEqual(await numbers(sqlite));
    expect(await numbers(memory)).toHaveLength(4);
  });

  it('readPeriod da los mismos vecinos', async () => {
    const { memory, sqlite } = await both();
    const expected = (await sqlite.readPeriod('2026-11-01', '2026-11-30')).boundaries;

    expect((await memory.readPeriod('2026-11-01', '2026-11-30')).boundaries).toEqual(expected);
    expect(expected).toHaveLength(4);
  });

  it('readPeriod devuelve los últimos números que pasa el test', async () => {
    const lastNumbers = [{ consultadoEl: NOW, numero: 12, puntoVenta: 3, tipo: 6 }];

    await expect(
      memoryVoucherRecordStore([], {}, lastNumbers).readPeriod('2026-11-01', '2026-11-30'),
    ).resolves.toMatchObject({
      lastNumbers,
    });
  });
});

describe('memoryVoucherRecordStore: listReceivers como el adaptador', () => {
  const local = (cae: number, fecha: string, receptorNumeroDocumento: string, receptorTipoDocumento: number) =>
    voucherRecord({ cae: String(cae), fecha, numero: cae % 100, receptorNumeroDocumento, receptorTipoDocumento });
  const exported = (cae: number, fecha: string, receptor: Partial<VoucherRecord>) =>
    voucherRecord({ cae: String(cae), fecha, numero: cae % 100, servicio: 'wsfex', tipo: 19, ...receptor });

  const RECEIVERS = [
    local(76_500_000_000_001, '2026-11-01', '30711111111', 80),
    { ...local(76_500_000_000_002, '2026-11-03', '30711111111', 86), receptorNombre: 'ACME' },
    local(76_500_000_000_003, '2026-11-03', '20222222223', 96),
    local(76_500_000_000_004, '2026-11-04', '0', 99),
    exported(76_500_000_000_005, '2026-11-05', {
      clienteId: 'cliente-1',
      receptorIdImpositivo: 'us-1',
      receptorNombre: 'Acme',
      receptorPais: 212,
    }),
    exported(76_500_000_000_006, '2026-11-06', {
      receptorIdImpositivo: 'US 1',
      receptorNombre: 'ACME Inc',
      receptorPais: 212,
    }),
    exported(76_500_000_000_007, '2026-11-07', { receptorNombre: 'Globex', receptorPais: 203 }),
    exported(76_500_000_000_008, '2026-11-08', { receptorNombre: 'globex', receptorPais: 203 }),
    exported(76_500_000_000_009, '2026-11-09', { receptorDomicilio: 'Sin nombre', receptorPais: 203 }),
    // Con ID y sin nombre: no se puede guardar, no cuenta.
    exported(76_500_000_000_010, '2026-11-10', { receptorIdImpositivo: 'SIN-NOMBRE', receptorPais: 203 }),
    // CDI y pasaporte: la base de clientes no los acepta, no cuentan (tampoco en el grupo de su número).
    local(76_500_000_000_011, '2026-11-11', '30711111111', 87),
    local(76_500_000_000_012, '2026-11-12', '55555555', 94),
    // El mismo día y el mismo número, Factura A y B a receptores distintos: desempata el tipo, igual en las dos.
    { ...local(76_500_000_000_013, '2026-11-13', '20333333334', 80), numero: 5, tipo: 1 },
    { ...local(76_500_000_000_014, '2026-11-13', '27444444445', 80), numero: 5, tipo: 6 },
  ];

  it('trae los mismos receptores, en el mismo orden y con el mismo último', async () => {
    const sqlite = openStore(temporaryDataDirectory());

    await sqlite.saveAll(RECEIVERS);

    const memory = memoryVoucherRecordStore(RECEIVERS.map((record) => storedRecord(record, NOW)));
    const expected = await sqlite.listReceivers();

    expect(await memory.listReceivers()).toEqual(expected);
    expect(expected.map(({ cantidad }) => cantidad)).toEqual([2, 2, 2, 1, 1, 1]);
    expect(expected.slice(3, 5).map(({ ultimo }) => ultimo.tipo)).toEqual([6, 1]);
  });
});
