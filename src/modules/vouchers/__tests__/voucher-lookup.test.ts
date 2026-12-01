import { describe, expect, it, vi } from 'vitest';

import type { ExportIssuedVoucher } from '../../export/export.types';
import { LocalDataError, type LocalDataErrorReason } from '../../local-data/local-data-error';
import type { IssuedVoucher } from '../voucher-history';
import { lookupVoucher, lookupVoucherList } from '../voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../voucher-query';
import type { StoredVoucherRecord, VoucherRecord, VoucherRecordStore } from '../voucher-record-store';

/**
 * LIBRO-1 PR 3a sin el CLI: qué se lee de la base, qué se le pide a ARCA y qué se guarda. Lo que ve quien usa el CLI,
 * con la base real y el SDK falso, está en src/cli/__tests__/voucher-queries.local-first.test.ts.
 */

const SCOPE = { environment: 'produccion', pointOfSale: 3 } as const;
const SAVED_AT = '2026-11-18T15:00:00.000Z';
const FC = resolveQueryableVoucher('fc');
const NCE = resolveQueryableVoucher('nce');

const cae = (number: number) => `7600000000${String(number).padStart(4, '0')}`;

/** Una Factura C como la da ARCA, con CAE. */
const issued = (number: number, emissionType: IssuedVoucher['emissionType'] = 'CAE'): IssuedVoucher => ({
  cae: cae(number),
  date: '20261105',
  documentNumber: 0,
  documentTypeCode: 99,
  emissionType,
  ivaAmount: 0,
  netAmount: 100,
  number,
  total: 100,
});

/** Lo guardado de ese número, con el detalle completo salvo que se pida otra cosa. */
const stored = (number: number, detalleCompleto = true): StoredVoucherRecord => ({
  cae: cae(number),
  detalleCompleto,
  fecha: '2026-11-05',
  fuente: 'emitido',
  numero: number,
  puntoVenta: 3,
  savedAt: SAVED_AT,
  servicio: 'wsfe',
  tipo: 11,
  totalCentavos: 10_000,
});

const fault = (reason: LocalDataErrorReason) => new LocalDataError(reason, reason);

interface Store extends VoucherRecordStore {
  readonly calls: string[];
  readonly saved: VoucherRecord[];
}

/** Una base en memoria con `records` guardados; `faults` hace fallar esas operaciones. */
function store(records: readonly StoredVoucherRecord[] = [], faults: Partial<Record<string, Error>> = {}): Store {
  const calls: string[] = [];
  const saved: VoucherRecord[] = [];
  const run = async <T>(method: string, value: () => T): Promise<T> => {
    calls.push(method);

    if (faults[method]) {
      throw faults[method];
    }

    return value();
  };

  return {
    calls,
    findByCae: (value) => run('findByCae', () => records.find((record) => record.cae === value)),
    findByNumber: (number) =>
      run('findByNumber', () =>
        records.find(
          (record) =>
            record.tipo === number.tipo && record.puntoVenta === number.puntoVenta && record.numero === number.numero,
        ),
      ),
    findByNumbers: (type, pointOfSale, numbers) =>
      run('findByNumbers', () =>
        records.filter(
          (record) => record.tipo === type && record.puntoVenta === pointOfSale && numbers.includes(record.numero),
        ),
      ),
    recordLastNumber: () => run('recordLastNumber', () => ({})),
    save: (record) =>
      run('save', () => {
        saved.push(record);

        return { kind: 'saved' } as const;
      }),
    saveAll: (list) =>
      run('saveAll', () => {
        saved.push(...list);

        return list.map(() => ({ kind: 'saved' }) as const);
      }),
    saved,
  };
}

function wsfe(answer: (number: number) => IssuedVoucher | undefined = (number) => issued(number)) {
  const gateway = {
    getLastNumber: vi.fn(async () => 4),
    getVoucher: vi.fn(async (number: number) => answer(number)),
  };

  return { gateway, source: { ...FC, gateway } as VoucherSource };
}

/** `queryArca` que anota si se abrió ARCA. */
function arca(source: VoucherSource) {
  const opened = vi.fn();

  return {
    opened,
    queryArca: async <T>(run: (value: VoucherSource) => Promise<T>) => {
      opened();

      return run(source);
    },
  };
}

describe('lookupVoucher', () => {
  const request = { ...SCOPE, number: 2 };

  it('guardado con el detalle completo: contesta con lo local, sin abrir ARCA', async () => {
    const records = store([stored(2)]);
    const { opened, queryArca } = arca(wsfe().source);
    const result = await lookupVoucher(FC, request, { arcaOnly: false, queryArca, records });

    expect(opened).not.toHaveBeenCalled();
    expect(result).toMatchObject({ local: {}, origin: { kind: 'local', savedAt: SAVED_AT }, voucher: { number: 2 } });
    expect(records.saved).toEqual([]);
  });

  it('lo guardado de otro tipo o punto de venta no cuenta', async () => {
    const records = store([
      { ...stored(2), tipo: 6 },
      { ...stored(2), puntoVenta: 4 },
    ]);
    const { opened, queryArca } = arca(wsfe().source);
    const result = await lookupVoucher(FC, request, { arcaOnly: false, queryArca, records });

    expect(opened).toHaveBeenCalledOnce();
    expect(result.origin).toEqual({ kind: 'arca' });
  });

  it('sin el detalle completo: va a ARCA y guarda lo traído, con fuente arca', async () => {
    const records = store([stored(2, false)]);
    const { opened, queryArca } = arca(wsfe().source);
    const result = await lookupVoucher(FC, request, { arcaOnly: false, queryArca, records });

    expect(opened).toHaveBeenCalledOnce();
    expect(result.origin).toEqual({ kind: 'arca' });
    expect(records.saved).toMatchObject([{ cae: cae(2), fuente: 'arca', numero: 2, puntoVenta: 3, tipo: 11 }]);
  });

  it('arcaOnly: no lee la base, pero guarda lo traído', async () => {
    const records = store([stored(2)]);
    const result = await lookupVoucher(FC, request, { arcaOnly: true, ...arca(wsfe().source), records });

    expect(records.calls).toEqual(['save']);
    expect(result.origin).toEqual({ kind: 'arca' });
  });

  it('CAEA: lo muestra y no lo guarda', async () => {
    const records = store();
    const result = await lookupVoucher(FC, request, {
      arcaOnly: false,
      ...arca(wsfe((number) => issued(number, 'CAEA')).source),
      records,
    });

    expect(result.voucher).toMatchObject({ cae: cae(2) });
    expect(records.calls).toEqual(['findByNumber']);
  });

  it('si leer falla por algo que dura, va a ARCA y no intenta guardar', async () => {
    const records = store([stored(2)], { findByNumber: fault('locked') });
    const result = await lookupVoucher(FC, request, { arcaOnly: false, ...arca(wsfe().source), records });

    expect(result).toMatchObject({ local: { readFailed: 'locked' }, origin: { kind: 'arca' } });
    expect(records.calls).toEqual(['findByNumber']);
  });

  it('si leer da dañada, va a ARCA y guarda: guardar repone la base', async () => {
    const records = store([], { findByNumber: fault('damaged') });
    const result = await lookupVoucher(FC, request, { arcaOnly: false, ...arca(wsfe().source), records });

    expect(result.local).toEqual({ readFailed: 'damaged' });
    expect(records.calls).toEqual(['findByNumber', 'save']);
  });

  it('si guardar falla, contesta igual con saveFailed', async () => {
    const records = store([], { save: fault('disk-full') });
    const result = await lookupVoucher(FC, request, { arcaOnly: false, ...arca(wsfe().source), records });

    expect(result).toMatchObject({ local: { saveFailed: 'disk-full' }, origin: { kind: 'arca' } });
  });

  it('un error que no es de la base tampoco hace fallar la consulta', async () => {
    const records = store([], { findByNumber: new Error('otra cosa') });
    const result = await lookupVoucher(FC, request, { arcaOnly: false, ...arca(wsfe().source), records });

    expect(result.local).toEqual({ readFailed: 'unexpected' });
  });

  it('sin base: la consulta de siempre a ARCA', async () => {
    const result = await lookupVoucher(FC, request, { arcaOnly: false, ...arca(wsfe().source) });

    expect(result).toMatchObject({ local: {}, origin: { kind: 'arca' }, voucher: { number: 2 } });
  });

  it('si ARCA dice que no existe, VOUCHER_NOT_FOUND', async () => {
    await expect(
      lookupVoucher(FC, request, { arcaOnly: false, ...arca(wsfe(() => undefined).source), records: store() }),
    ).rejects.toMatchObject({ code: 'VOUCHER_NOT_FOUND' });
  });
});

describe('lookupVoucherList', () => {
  const request = { ...SCOPE, limit: 4 };

  it('sin base, por wsfe: lo de ARCA, como antes', async () => {
    const { gateway, source } = wsfe();
    const result = await lookupVoucherList(source, { ...request, limit: 1 }, { arcaOnly: false });

    expect(result).toMatchObject({ ...SCOPE, ...FC, origins: [{ kind: 'arca' }], vouchers: [{ number: 4 }] });
    expect(gateway.getLastNumber).toHaveBeenCalledWith(3, 11);
    expect(gateway.getVoucher.mock.calls).toEqual([[4, 3, 11]]);
  });

  it('sin base, por wsfex', async () => {
    const gateway = {
      getLastVoucherNumber: vi.fn(async () => 2),
      getVoucher: vi.fn(async ({ number }: { number: number }) => ({ number }) as ExportIssuedVoucher),
    };
    const result = await lookupVoucherList(
      { ...NCE, gateway } as VoucherSource,
      { ...request, limit: 1 },
      { arcaOnly: false },
    );

    expect(result).toMatchObject({ ...SCOPE, ...NCE, vouchers: [{ number: 2 }] });
    expect(gateway.getLastVoucherNumber).toHaveBeenCalledWith(21, 3);
    expect(gateway.getVoucher.mock.calls).toEqual([[{ arcaType: 21, number: 2, pointOfSale: 3 }]]);
  });

  it('mezcla: lo guardado completo de la base, el resto de ARCA, y guarda el último número y lo traído', async () => {
    const records = store([stored(4), stored(2), stored(1, false)]);
    const { gateway, source } = wsfe();
    const result = await lookupVoucherList(source, request, { arcaOnly: false, records });

    expect(gateway.getVoucher.mock.calls.map(([number]) => number)).toEqual([3, 1]);
    expect(result.vouchers.map((voucher) => voucher.number)).toEqual([4, 3, 2, 1]);
    expect(result.origins.map((origin) => origin.kind)).toEqual(['local', 'arca', 'local', 'arca']);
    expect(records.calls).toEqual(['findByNumbers', 'recordLastNumber', 'saveAll']);
    expect(records.saved.map((record) => record.numero)).toEqual([3, 1]);
  });

  it('uno que ARCA dice que no existe no va en la lista', async () => {
    const { source } = wsfe((number) => (number === 3 ? undefined : issued(number)));
    const result = await lookupVoucherList(source, request, { arcaOnly: false, records: store() });

    expect(result.vouchers.map((voucher) => voucher.number)).toEqual([4, 2, 1]);
    expect(result.origins).toHaveLength(3);
  });

  it('arcaOnly: no lee la base, todo de ARCA, y guarda igual', async () => {
    const records = store([stored(4), stored(3), stored(2), stored(1)]);
    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: true, records });

    expect(result.origins.map((origin) => origin.kind)).toEqual(['arca', 'arca', 'arca', 'arca']);
    expect(records.calls).toEqual(['recordLastNumber', 'saveAll']);
  });

  it('todo guardado: no hay saveAll', async () => {
    const records = store([stored(4), stored(3), stored(2), stored(1)]);
    const { gateway, source } = wsfe();

    await lookupVoucherList(source, request, { arcaOnly: false, records });

    expect(gateway.getVoucher).not.toHaveBeenCalled();
    expect(records.calls).toEqual(['findByNumbers', 'recordLastNumber']);
  });

  it('si leer falla por algo que dura, todo de ARCA y sin escribir', async () => {
    const records = store([stored(4)], { findByNumbers: fault('locked') });
    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: false, records });

    expect(result.local).toEqual({ readFailed: 'locked' });
    expect(result.origins.map((origin) => origin.kind)).toEqual(['arca', 'arca', 'arca', 'arca']);
    expect(records.calls).toEqual(['findByNumbers']);
  });

  it('si registrar el último número falla por algo que dura, no intenta saveAll', async () => {
    const records = store([], { recordLastNumber: fault('read-only') });
    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: false, records });

    expect(result.local).toEqual({ saveFailed: 'read-only' });
    expect(records.calls).toEqual(['findByNumbers', 'recordLastNumber']);
  });

  it('si registrar el último número falla por algo que no dura, guarda igual lo traído', async () => {
    const records = store([], { recordLastNumber: fault('damaged') });
    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: false, records });

    expect(result.local).toEqual({ saveFailed: 'damaged' });
    expect(records.calls).toEqual(['findByNumbers', 'recordLastNumber', 'saveAll']);
    expect(records.saved.map((record) => record.numero)).toEqual([4, 3, 2, 1]);
  });

  it('si guardar lo traído falla, la lista sale igual con saveFailed', async () => {
    const records = store([], { saveAll: fault('disk-full') });
    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: false, records });

    expect(result.vouchers.map((voucher) => voucher.number)).toEqual([4, 3, 2, 1]);
    expect(result.local).toEqual({ saveFailed: 'disk-full' });
  });

  it('lo que pasó además al escribir vuelve en local', async () => {
    const records = store();
    const recovered = { setAside: '/datos/comprobantes.danada.db' };

    records.recordLastNumber = async () => ({ backupFailed: { reason: 'disk-full' }, recovered });

    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: false, records });

    expect(result.local).toEqual({ backupFailed: { reason: 'disk-full' }, recovered });
  });
});
