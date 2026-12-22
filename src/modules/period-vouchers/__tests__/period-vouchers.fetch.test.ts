import { describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../local-data/local-data-error';
import type { VoucherSource } from '../../vouchers/voucher-query';
import type { VoucherRecordStore } from '../../vouchers/voucher-record-store';
import { fetchMissingVouchers } from '../period-vouchers.fetch';

describe('traer de ARCA los que faltan, con la base que no se puede usar', () => {
  it('con la lectura que falla por algo que dura, frena en la primera tanda', async () => {
    const getVoucher = vi.fn(async (number: number) => ({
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
    }));
    const locked = () => Promise.reject(new LocalDataError('locked', 'La base está tomada.'));
    const records = { findByNumbers: locked, save: locked, saveAll: locked } as unknown as VoucherRecordStore;
    const source = {
      gateway: { getVoucher },
      service: 'wsfe',
      voucherKind: { arcaType: 1 },
    } as unknown as VoucherSource;

    const fetched = await fetchMissingVouchers({
      environment: 'produccion',
      lookup: { arcaOnly: false, records },
      onProgress: () => undefined,
      periodo: { desde: '2026-11-01', hasta: '2026-11-30' },
      ranges: [{ desde: 101, hasta: 112, puntoVenta: 3, tipo: 1 }],
      signal: new AbortController().signal,
      sourceOf: () => source,
    });

    expect(getVoucher).toHaveBeenCalledTimes(4);
    expect(fetched.stopped).toBe(true);
    expect(fetched.saved).toBe(0);
  });
});
