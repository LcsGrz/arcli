import { describe, expect, it, vi } from 'vitest';

import { isQueryError } from '../../../lib/errors/query-error';
import { currentQuerySignal, withCancellableQueries } from '../../../services/arca/query-cancellation';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { type IssuedVoucher, VoucherQueryError } from '../../vouchers/voucher-history';
import type { LookedUpVoucherPage } from '../../vouchers/voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../../vouchers/voucher-query';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import { voucherBatches } from '../voucher-batches';

/** La carga por tandas del selector de comprobantes, sin pantalla ni teclas. */

const SAVED_AT = '2026-11-18T15:00:00.000Z';
const FC = resolveQueryableVoucher('fc');

const cae = (number: number) => `7600000000${String(number).padStart(4, '0')}`;

const issued = (number: number): IssuedVoucher => ({
  cae: cae(number),
  date: '20261105',
  documentNumber: 0,
  documentTypeCode: 99,
  emissionType: 'CAE',
  ivaAmount: 0,
  netAmount: 100,
  number,
  total: 100,
});

const stored = (number: number): StoredVoucherRecord => ({
  cae: cae(number),
  detalleCompleto: true,
  fecha: '2026-11-05',
  fuente: 'emitido',
  numero: number,
  puntoVenta: 3,
  savedAt: SAVED_AT,
  servicio: 'wsfe',
  tipo: 11,
  totalCentavos: 10_000,
});

const numbers = (vouchers: ReadonlyArray<{ readonly number: number }>) => vouchers.map((voucher) => voucher.number);

interface Setup {
  readonly answer?: (number: number) => IssuedVoucher | Promise<IssuedVoucher>;
  readonly lastNumber?: number;
  readonly arcaOnly?: boolean;
  readonly saved?: readonly StoredVoucherRecord[];
}

/** Tandas de a 2 desde el último número, con ARCA falsa, una base en memoria y las páginas sin guardar en `pages`. */
function setup({ answer = issued, lastNumber = 5, arcaOnly = false, saved = [] }: Setup = {}) {
  const getVoucher = vi.fn(async (number: number) => answer(number));
  const records = memoryVoucherRecordStore(saved);
  const pages: LookedUpVoucherPage[] = [];
  const batches = voucherBatches<IssuedVoucher>({
    cancellable: withCancellableQueries,
    environment: 'produccion',
    lastNumber,
    options: { arcaOnly, records },
    pageSize: 2,
    pointOfSale: 3,
    saves: { later: (page) => void pages.push(page), records },
    source: {
      lookup: { ...FC, gateway: { getLastNumber: async () => lastNumber, getVoucher } } as VoucherSource,
      vouchersOf: (list) => (list.service === 'wsfe' ? list.vouchers : []),
    },
  });
  const next = async () => batches.add(await batches.load());

  return { batches, getVoucher, next, pages, records };
}

describe('voucherBatches', () => {
  it('antes de cargar no hay nada y la primera tanda está pendiente', () => {
    const { batches, getVoucher } = setup();

    expect(batches).toMatchObject({ firstBatchPending: true, loading: undefined, savedFromArca: 0, vouchers: [] });
    expect(getVoucher).not.toHaveBeenCalled();
  });

  it('carga la primera tanda y la siguiente, del más nuevo al más viejo', async () => {
    const { batches, next } = setup();

    await next();

    expect(numbers(batches.vouchers)).toEqual([5, 4]);
    expect(batches).toMatchObject({ firstBatchPending: false, hasMore: true });

    await next();

    expect(numbers(batches.vouchers)).toEqual([5, 4, 3, 2]);
  });

  it('una tanda no se suma a la lista hasta `add`', async () => {
    const { batches } = setup();

    const batch = await batches.load();

    expect(numbers(batch.vouchers)).toEqual([5, 4]);
    expect(batches).toMatchObject({ firstBatchPending: true, vouchers: [] });
  });

  it('llega al final sin bajar de 1', async () => {
    const { batches, getVoucher, next } = setup({ lastNumber: 3 });

    await next();
    await next();

    expect(numbers(batches.vouchers)).toEqual([3, 2, 1]);
    expect(batches.hasMore).toBe(false);
    expect(getVoucher.mock.calls.map(([number]) => number)).toEqual([3, 2, 1]);
  });

  it('un punto de venta sin comprobantes termina en la primera tanda', async () => {
    const { batches, next } = setup({ lastNumber: 0 });

    await next();

    expect(batches).toMatchObject({ firstBatchPending: false, hasMore: false, skippedAny: false, vouchers: [] });
  });

  it('salta lo que existe y no se pudo leer, y lo dice en la tanda', async () => {
    const { batches } = setup({
      answer: (number) => {
        if (number === 4) {
          throw new VoucherQueryError('ilegible', {}, '', 'ilegible', { existing: { cae: cae(4), number: 4 } });
        }

        return issued(number);
      },
    });

    const batch = await batches.load();

    expect(numbers(batch.vouchers)).toEqual([5]);
    expect(numbers(batch.skipped)).toEqual([4]);
    expect(batches.skippedAny).toBe(false);

    batches.add(batch);

    expect(batches.skippedAny).toBe(true);
  });

  it('dice de dónde salió cada uno: de lo guardado o de ARCA', async () => {
    const { batches, getVoucher, next } = setup({ saved: [stored(5)] });

    await next();

    const [fromLocal, fromArca] = batches.vouchers;

    expect(batches.originOf(fromLocal!)).toEqual({ kind: 'local', savedAt: SAVED_AT });
    expect(batches.originOf(fromArca!)).toEqual({ kind: 'arca' });
    expect(getVoucher.mock.calls.map(([number]) => number)).toEqual([4]);
  });

  describe('falla de ARCA', () => {
    /** ARCA contesta con un error mientras `broken` esté puesto para ese número. */
    function failing(failAt: number) {
      const state = { broken: true };
      const made = setup({
        answer: (number) => {
          if (state.broken && number === failAt) {
            throw new VoucherQueryError('ARCA está caída', {}, '', 'caída');
          }

          return issued(number);
        },
      });

      return { ...made, state };
    }

    it('en la primera tanda: sigue pendiente y al reintentar pide la misma', async () => {
      const { batches, pages, state } = failing(5);

      await expect(batches.load()).rejects.toSatisfy(isQueryError);
      expect(batches).toMatchObject({ firstBatchPending: true, hasMore: true, vouchers: [] });

      state.broken = false;
      batches.loadInBackground();
      batches.add(await batches.loading!);

      expect(numbers(batches.vouchers)).toEqual([5, 4]);
      // Sigue siendo la primera (registra el último número), no una página para guardar después.
      expect(pages).toEqual([]);
    });

    it('en el medio: no se pierde lo cargado y al reintentar pide la misma', async () => {
      const { batches, next, state } = failing(2);

      await next();
      batches.loadInBackground();
      await expect(batches.loading).rejects.toThrow('ARCA está caída');
      batches.discard();

      expect(batches.loading).toBeUndefined();
      expect(numbers(batches.vouchers)).toEqual([5, 4]);
      expect(batches.hasMore).toBe(true);

      state.broken = false;
      await next();

      expect(numbers(batches.vouchers)).toEqual([5, 4, 3, 2]);
    });
  });

  describe('guardar lo traído', () => {
    it('la primera tanda se guarda al cargarla y suma a `savedFromArca`', async () => {
      const { batches, next, pages, records } = setup();

      await next();

      expect(records.saved.map((record) => record.numero)).toEqual([5, 4]);
      expect(batches.savedFromArca).toBe(2);
      expect(pages).toEqual([]);
    });

    it('las siguientes quedan para guardar después y se suman con `countSaved`', async () => {
      const { batches, next, pages, records } = setup();

      await next();
      await next();

      expect(records.saved).toHaveLength(2);
      expect(batches.savedFromArca).toBe(2);
      expect(pages).toHaveLength(1);

      batches.countSaved((await pages[0]!.save()).savedFromArca);

      expect(records.saved.map((record) => record.numero)).toEqual([5, 4, 3, 2]);
      expect(batches.savedFromArca).toBe(4);
    });

    it('una tanda descartada también queda para guardar, y se vuelve a pedir', async () => {
      const { batches, next, pages } = setup();

      await next();
      batches.loadInBackground();
      await batches.loading;
      batches.discard();

      expect(pages).toHaveLength(1);
      expect(numbers(batches.vouchers)).toEqual([5, 4]);

      await next();

      expect(numbers(batches.vouchers)).toEqual([5, 4, 3, 2]);
    });
  });

  it('cortar mientras carga aborta las consultas de la tanda en segundo plano', async () => {
    // De la segunda tanda en adelante, ARCA no contesta: solo la señal de la consulta la corta.
    const { batches, getVoucher, next, pages } = setup({
      answer: (number) => {
        const signal = currentQuerySignal();

        return signal
          ? new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
          : issued(number);
      },
    });

    await next();
    batches.loadInBackground();
    await vi.waitFor(() => expect(getVoucher).toHaveBeenCalledTimes(4));
    batches.close();

    await expect(batches.loading).rejects.toMatchObject({ name: 'AbortError' });
    expect(numbers(batches.vouchers)).toEqual([5, 4]);
    expect(pages).toEqual([]);
  });
});
