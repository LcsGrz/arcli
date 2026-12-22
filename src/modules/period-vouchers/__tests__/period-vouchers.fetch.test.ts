import { describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../local-data/local-data-error';
import type { VoucherSource } from '../../vouchers/voucher-query';
import type { VoucherRecordStore } from '../../vouchers/voucher-record-store';
import { fetchMissingVouchers } from '../period-vouchers.fetch';

/** Lo que devolvería ARCA para una Factura A de noviembre. */
const issued = (number: number) => ({
  cae: String(88_000_000_000_000 + number),
  concept: 1,
  currency: 'PES',
  date: '20261110',
  documentNumber: 30712222227,
  documentTypeCode: 80,
  emissionType: 'CAE',
  exchangeRate: 1,
  ivaAmount: 210,
  netAmount: 1000,
  number,
  total: 1210,
});

const sourceWith = (getVoucher: (number: number, pointOfSale: number) => Promise<unknown>) =>
  ({ gateway: { getVoucher }, service: 'wsfe', voucherKind: { arcaType: 1 } }) as unknown as VoucherSource;

const fetch = (source: VoucherSource, records: unknown, ranges: Parameters<typeof fetchMissingVouchers>[0]['ranges']) =>
  fetchMissingVouchers({
    environment: 'produccion',
    lookup: { arcaOnly: false, records: records as VoucherRecordStore },
    onProgress: () => undefined,
    periodo: { desde: '2026-11-01', hasta: '2026-11-30' },
    ranges,
    signal: new AbortController().signal,
    sourceOf: () => source,
  });

const range = { desde: 101, hasta: 112, puntoVenta: 3, tipo: 1 };

describe('traer de ARCA los que faltan, con la base que no se puede usar', () => {
  it('con la lectura que falla por algo que dura, frena en la primera tanda', async () => {
    const locked = () => Promise.reject(new LocalDataError('locked', 'La base está tomada.'));
    const records = { findByNumbers: locked, save: locked, saveAll: locked };
    const getVoucher = vi.fn(async (number: number) => issued(number));
    const fetched = await fetch(sourceWith(getVoucher), records, [range]);

    expect(getVoucher).toHaveBeenCalledTimes(4);
    expect(fetched.stopped).toBe(true);
    expect(fetched.saved).toBe(0);
  });

  it('si se lee y no deja escribir, frena en la primera tanda', async () => {
    const readOnly = () => Promise.reject(new LocalDataError('read-only', 'La base es de solo lectura.'));
    const records = { findByNumbers: async () => [], save: readOnly, saveAll: readOnly };
    const getVoucher = vi.fn(async (number: number) => issued(number));
    const fetched = await fetch(sourceWith(getVoucher), records, [range]);

    expect(getVoucher).toHaveBeenCalledTimes(4);
    expect(fetched.stopped).toBe(true);
    expect(fetched.saved).toBe(0);
  });
});

describe('traer de ARCA hacia atrás, con el servicio que deja de contestar', () => {
  it('lo que quedó para seguir no se ofrece: se dice que no se pidió', async () => {
    const records = {
      findByNumbers: async () => [],
      save: async () => ({ kind: 'saved' }),
      saveAll: async (saved: unknown[]) => saved.map(() => ({ kind: 'saved' })),
    };
    const getVoucher = vi.fn(async (number: number, pointOfSale: number) => {
      if (pointOfSale === 4) {
        throw new Error('connect ECONNREFUSED 200.1.2.3:443');
      }

      return issued(number);
    });
    const fetched = await fetch(sourceWith(getVoucher), records, [
      { desde: 200, haciaAtras: 1, hasta: 200, puntoVenta: 3, tipo: 1 },
      { desde: 101, hasta: 104, puntoVenta: 4, tipo: 1 },
    ]);

    expect(fetched.askedBackward).toBe(50);
    expect(fetched.pending).toEqual([]);
    expect(fetched.skipped).toEqual([
      { puntoVenta: 3, tipo: 1 },
      { puntoVenta: 4, tipo: 1 },
    ]);
  });
});
