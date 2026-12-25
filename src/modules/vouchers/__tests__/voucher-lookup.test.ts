import { describe, expect, it, vi } from 'vitest';

import { AppError, ConfigurationError } from '../../../lib/errors/app-error';
import { ArcaDeadlineError } from '../../../lib/errors/deadline-error';
import { QueryCancelledError } from '../../../lib/errors/query-cancelled';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import type { ExportIssuedVoucher } from '../../export/export.types';
import { LocalDataError, type LocalDataErrorReason } from '../../local-data/local-data-error';
import { type IssuedVoucher, VoucherQueryError } from '../voucher-history';
import {
  isArcaOnly,
  lookupVoucher,
  lookupVoucherIfExists,
  lookupVoucherList,
  lookupVoucherPage,
} from '../voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../voucher-query';
import type { SaveOutcome, StoredVoucherRecord } from '../voucher-record-store';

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

/** Una base en memoria con `records` guardados; `faults` hace fallar esas operaciones. */
const store = memoryVoucherRecordStore;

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

  it('uno de ARCA que no se puede pasar a la base: contesta igual, con saveFailed unexpected', async () => {
    const records = store();
    const nan = (number: number) => ({ ...issued(number), taxes: [{ amount: 1, base: 1, id: 99, rate: Number.NaN }] });
    const result = await lookupVoucher(FC, request, { arcaOnly: false, ...arca(wsfe(nan).source), records });

    expect(result).toMatchObject({
      local: { saveFailed: 'unexpected' },
      origin: { kind: 'arca' },
      voucher: { number: 2 },
    });
    expect(records.saved).toEqual([]);
  });

  it('sin el detalle completo: va a ARCA y guarda lo traído, con fuente arca', async () => {
    const records = store([stored(2, false)]);
    const { opened, queryArca } = arca(wsfe().source);
    const result = await lookupVoucher(FC, request, { arcaOnly: false, queryArca, records });

    expect(opened).toHaveBeenCalledOnce();
    expect(result.origin).toEqual({ kind: 'arca' });
    expect(records.saved).toMatchObject([{ cae: cae(2), fuente: 'arca', numero: 2, puntoVenta: 3, tipo: 11 }]);
  });

  describe('guardado entero, pero le falta algo a quien llama (`lacks`)', () => {
    const lookup = (error: unknown, arcaOnly = false) =>
      lookupVoucher(FC, request, {
        arcaOnly,
        lacks: () => true,
        queryArca: () => Promise.reject(error),
        records: store([stored(2)]),
      });

    it.each<[string, Error]>([
      ['la red falla', new Error('connect ECONNREFUSED 200.1.116.1:443')],
      ['ARCA vence su plazo', new ArcaDeadlineError('ARCA', 60_000)],
      ['el login en WSAA vence su plazo', new ArcaDeadlineError('WSAA', 60_000)],
      ['no se llega a WSAA', new Error('getaddrinfo ENOTFOUND wsaa.afip.gov.ar')],
      ['ARCA contesta con un error', new VoucherQueryError('Error interno', {}, 'Volvé a consultar.', '500')],
    ])('si %s, contesta con lo guardado', async (_name, error) => {
      expect(await lookup(error)).toMatchObject({ local: {}, origin: { kind: 'local', savedAt: SAVED_AT } });
    });

    it.each<[string, Error]>([
      ['Ctrl+C', new QueryCancelledError()],
      ['ARCA dice que no existe', new AppError('No existe', { code: 'VOUCHER_NOT_FOUND' })],
      ['un certificado que no sirve', new ConfigurationError('Certificado vencido')],
    ])('%s sigue siendo un error', async (_name, error) => {
      await expect(lookup(error)).rejects.toBe(error);
    });

    it('con arcaOnly, también si la red falla', async () => {
      const error = new Error('connect ECONNREFUSED 200.1.116.1:443');

      await expect(lookup(error, true)).rejects.toBe(error);
    });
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

  describe('ARCA dice que no existe uno que está guardado', () => {
    const missing = (options: Partial<Parameters<typeof lookupVoucher>[2]>, voucher = FC) =>
      lookupVoucher(voucher, request, { arcaOnly: false, ...arca(wsfe(() => undefined).source), ...options });

    it.each([
      ['sin el detalle completo', { records: store([stored(2, false)]) }],
      ['sin el detalle completo, con arcaOnly', { arcaOnly: true, records: store([stored(2, false)]) }],
      ['entero, pero le falta algo a quien llama', { lacks: () => true, records: store([stored(2)]) }],
    ])('%s: lo dice, con el mismo código', async (_name, options) => {
      await expect(missing(options)).rejects.toMatchObject({
        code: 'VOUCHER_NOT_FOUND',
        message:
          'La factura C N° 00003-00000002 está guardada en esta computadora, pero ARCA (producción) no da su detalle.',
      });
    });

    it('un recibo va en masculino', async () => {
      const records = store([{ ...stored(2, false), tipo: 15 }]);

      await expect(missing({ records }, resolveQueryableVoucher('rc'))).rejects.toThrow(
        'El recibo C N° 00003-00000002 está guardado en esta computadora',
      );
    });

    it('con arcaOnly, uno entero sigue sin existir: `consultar` sin `--arca` lo muestra', async () => {
      await expect(missing({ arcaOnly: true, records: store([stored(2)]) })).rejects.toThrow(/^No existe la factura C/);
    });

    it('si con arcaOnly no se puede leer la base, no existe', async () => {
      const records = store([], { findByNumber: fault('locked') });

      await expect(missing({ arcaOnly: true, records })).rejects.toThrow(/^No existe la factura C/);
    });
  });
});

describe('lookupVoucherList', () => {
  const request = { ...SCOPE, limit: 4 };

  it('sin base, por wsfe: lo de ARCA, como antes', async () => {
    const { gateway, source } = wsfe();
    const result = await lookupVoucherList(source, { ...request, limit: 1 }, { arcaOnly: false });

    expect(result).toMatchObject({
      ...SCOPE,
      ...FC,
      origins: [{ kind: 'arca' }],
      savedFromArca: 0,
      vouchers: [{ number: 4 }],
    });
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
    expect(result.savedFromArca).toBe(2);
  });

  it('con el último número que ya pidió quien llama: no lo pide de nuevo, pero lo registra (LIBRO-1 PR 3b)', async () => {
    const records = store();
    const { gateway, source } = wsfe();
    const result = await lookupVoucherList(source, { ...request, lastNumber: 2 }, { arcaOnly: false, records });

    expect(gateway.getLastNumber).not.toHaveBeenCalled();
    expect(result.vouchers.map((voucher) => voucher.number)).toEqual([2, 1]);
    expect(records.calls).toEqual(['findByNumbers', 'recordLastNumber', 'saveAll']);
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
    expect(result.savedFromArca).toBe(4);
  });

  it('todo guardado: no hay saveAll', async () => {
    const records = store([stored(4), stored(3), stored(2), stored(1)]);
    const { gateway, source } = wsfe();

    const result = await lookupVoucherList(source, request, { arcaOnly: false, records });

    expect(gateway.getVoucher).not.toHaveBeenCalled();
    expect(result.savedFromArca).toBe(0);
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
    expect(result.savedFromArca).toBe(0);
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
    expect(result.savedFromArca).toBe(0);
  });

  it('uno cuyo CAE ya estaba guardado con otro número no se pisa: no cuenta como guardado', async () => {
    const records = store();
    const other = { numero: 9, puntoVenta: 3, tipo: 11 };

    records.saveAll = async (list) =>
      list.map((record) =>
        record.numero === 4 ? { kind: 'cae-on-other-number' as const, saved: other } : { kind: 'saved' as const },
      );

    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: false, records });

    expect(result.savedFromArca).toBe(3);
  });

  it('lo que ya estaba guardado (aunque se complete o esté reemplazado) no cuenta; lo que reemplaza a otro CAE, sí', async () => {
    const records = store();

    records.saveAll = async (list) =>
      list.map((record): SaveOutcome => {
        switch (record.numero) {
          case 4:
            return { kind: 'already-saved' };
          case 3:
            return { differences: [], kind: 'already-saved', replacedBy: cae(9) };
          case 2:
            return { kind: 'replaced', previousCae: cae(8) };
          default:
            return { kind: 'saved' };
        }
      });

    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: true, records });

    expect(result.savedFromArca).toBe(2);
  });

  it('con arcaOnly y todo ya guardado, no cuenta ninguno', async () => {
    const records = store();

    records.saveAll = async (list) => list.map((): SaveOutcome => ({ kind: 'already-saved' }));

    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: true, records });

    expect(result.savedFromArca).toBe(0);
  });

  it('un mismo CAE que llega dos veces cuenta una', async () => {
    const { source } = wsfe(() => issued(1));
    const result = await lookupVoucherList(source, request, { arcaOnly: false, records: store() });

    expect(result.vouchers).toHaveLength(4);
    expect(result.savedFromArca).toBe(1);
  });

  it('lo que pasó además al escribir vuelve en local', async () => {
    const records = store();
    const recovered = { setAside: '/datos/comprobantes.danada.db' };

    records.recordLastNumber = async () => ({ backupFailed: { reason: 'disk-full' }, recovered });

    const result = await lookupVoucherList(wsfe().source, request, { arcaOnly: false, records });

    expect(result.local).toEqual({ backupFailed: { reason: 'disk-full' }, recovered });
  });
});

/* LIBRO-1 PR 3b (docs/backlog/diseno-libro-1-3b.md, Núcleo): lo que el asistente necesita además de lo de 3a. */

describe('isArcaOnly (LIBRO-1 PR 3b)', () => {
  it('en testing, siempre ARCA', () => {
    expect(isArcaOnly({}, { environment: 'testing' })).toBe(true);
  });

  it('en producción, la base primero salvo con --arca', () => {
    expect(isArcaOnly({}, { environment: 'produccion' })).toBe(false);
    expect(isArcaOnly({ arca: false }, { environment: 'produccion' })).toBe(false);
    expect(isArcaOnly({ arca: true }, { environment: 'produccion' })).toBe(true);
  });
});

describe('lookupVoucherPage (LIBRO-1 PR 3b)', () => {
  const request = { ...SCOPE, fromNumber: 3, limit: 2 };

  it('desde un número: lo guardado de la base, el resto de ARCA, sin pedir ni registrar el último', async () => {
    const records = store([stored(3), stored(4)]);
    const { gateway, source } = wsfe();
    const result = await lookupVoucherPage(source, request, { arcaOnly: false, records });

    expect(gateway.getLastNumber).not.toHaveBeenCalled();
    expect(gateway.getVoucher.mock.calls.map(([number]) => number)).toEqual([2]);
    expect(result).toMatchObject({ ...SCOPE, ...FC });
    expect(result.vouchers.map((voucher) => voucher.number)).toEqual([3, 2]);
    expect(result.origins).toEqual([{ kind: 'local', savedAt: SAVED_AT }, { kind: 'arca' }]);
    expect(await result.save()).toEqual({ local: {}, savedFromArca: 1 });
    expect(records.calls).toEqual(['findByNumbers', 'saveAll']);
    expect(records.saved.map((record) => record.numero)).toEqual([2]);
  });

  it('no baja de 1', async () => {
    const { gateway, source } = wsfe();
    const result = await lookupVoucherPage(
      source,
      { ...SCOPE, fromNumber: 1, limit: 4 },
      { arcaOnly: false, records: store() },
    );

    expect(gateway.getVoucher.mock.calls.map(([number]) => number)).toEqual([1]);
    expect(result.vouchers.map((voucher) => voucher.number)).toEqual([1]);
  });

  it('arcaOnly: no lee la base, todo de ARCA, y guarda igual', async () => {
    const records = store([stored(3), stored(2)]);
    const { gateway, source } = wsfe();
    const result = await lookupVoucherPage(source, request, { arcaOnly: true, records });

    expect(gateway.getVoucher.mock.calls.map(([number]) => number)).toEqual([3, 2]);
    expect(result.origins.map((origin) => origin.kind)).toEqual(['arca', 'arca']);
    await result.save();
    expect(records.calls).toEqual(['saveAll']);
  });

  it('si leer falla por algo que dura, todo de ARCA y sin escribir', async () => {
    const records = store([stored(3)], { findByNumbers: fault('locked') });
    const result = await lookupVoucherPage(wsfe().source, request, { arcaOnly: false, records });

    expect(result.local).toEqual({ readFailed: 'locked' });
    expect(result.origins.map((origin) => origin.kind)).toEqual(['arca', 'arca']);
    // `save` no escribe ni repite lo de la lectura.
    expect(await result.save()).toEqual({ local: {}, savedFromArca: 0 });
    expect(records.calls).toEqual(['findByNumbers']);
  });

  // Tests primero: "Cargar más" redibuja sin esperar el guardado (con la base tomada por otro, guardar espera).
  it('devuelve la página sin guardar: lo traído se guarda recién con save()', async () => {
    const records = store([stored(3)]);
    const page = await lookupVoucherPage(wsfe().source, request, { arcaOnly: false, records });

    expect(records.calls).toEqual(['findByNumbers']);
    expect(page.savedFromArca).toBe(0);
    expect(page.vouchers.map((voucher) => voucher.number)).toEqual([3, 2]);

    const saved = await page.save();

    expect(records.calls).toEqual(['findByNumbers', 'saveAll']);
    expect(records.saved.map((record) => record.numero)).toEqual([2]);
    expect(saved).toEqual({ local: {}, savedFromArca: 1 });
    // Una sola vez, aunque se pida de nuevo.
    expect(await page.save()).toBe(saved);
    expect(records.calls).toEqual(['findByNumbers', 'saveAll']);
  });

  it('si guardar falla, save() lo dice sin repetir lo de la lectura', async () => {
    const records = store([], { saveAll: fault('locked') });
    const page = await lookupVoucherPage(wsfe().source, request, { arcaOnly: false, records });

    expect(await page.save()).toEqual({ local: { saveFailed: 'locked' }, savedFromArca: 0 });
  });

  it('uno que no se puede pasar a la base (alícuota NaN): save() no falla, guarda los demás y dice unexpected', async () => {
    const records = store();
    const nan = (number: number) =>
      number === 2 ? { ...issued(2), taxes: [{ amount: 1, base: 1, id: 99, rate: Number.NaN }] } : issued(number);
    const page = await lookupVoucherPage(wsfe(nan).source, request, { arcaOnly: false, records });

    expect(await page.save()).toEqual({ local: { saveFailed: 'unexpected' }, savedFromArca: 1 });
    expect(records.saved.map((record) => record.numero)).toEqual([3]);
  });

  it('por wsfex, tampoco pide el último número', async () => {
    const gateway = {
      getLastVoucherNumber: vi.fn(async () => 9),
      getVoucher: vi.fn(async ({ number }: { number: number }) => ({ number }) as ExportIssuedVoucher),
    };
    const result = await lookupVoucherPage({ ...NCE, gateway } as VoucherSource, request, {
      arcaOnly: false,
    });

    expect(gateway.getLastVoucherNumber).not.toHaveBeenCalled();
    expect(gateway.getVoucher.mock.calls).toEqual([
      [{ arcaType: 21, number: 3, pointOfSale: 3 }],
      [{ arcaType: 21, number: 2, pointOfSale: 3 }],
    ]);
    expect(result.vouchers.map((voucher) => voucher.number)).toEqual([3, 2]);
  });
});

describe('lookupVoucherIfExists (LIBRO-1 PR 3b)', () => {
  const request = { ...SCOPE, number: 2 };

  it('si ARCA dice que no existe, missing, sin error ni guardado', async () => {
    const records = store();
    const result = await lookupVoucherIfExists(FC, request, {
      arcaOnly: false,
      ...arca(wsfe(() => undefined).source),
      records,
    });

    expect(result).toEqual({ local: {}, missing: true });
    expect(records.saved).toEqual([]);
  });

  it('si no existe y la base no se pudo leer, lo dice igual: el selector avisa la base', async () => {
    const records = store([], { findByNumber: fault('damaged') });
    const result = await lookupVoucherIfExists(FC, request, {
      arcaOnly: false,
      ...arca(wsfe(() => undefined).source),
      records,
    });

    expect(result).toEqual({ local: { readFailed: 'damaged' }, missing: true });
  });

  it('si no existe y está guardado sin el detalle, vuelve lo guardado', async () => {
    const result = await lookupVoucherIfExists(FC, request, {
      arcaOnly: false,
      ...arca(wsfe(() => undefined).source),
      records: store([stored(2, false)]),
    });

    expect(result).toEqual({ local: {}, missing: true, saved: stored(2, false) });
  });

  it('guardado: lo de la base, sin abrir ARCA', async () => {
    const { opened, queryArca } = arca(wsfe().source);
    const result = await lookupVoucherIfExists(FC, request, {
      arcaOnly: false,
      queryArca,
      records: store([stored(2)]),
    });

    expect(opened).not.toHaveBeenCalled();
    expect(result).toMatchObject({ origin: { kind: 'local', savedAt: SAVED_AT }, voucher: { number: 2 } });
  });

  it('de ARCA: lo guarda, como lookupVoucher', async () => {
    const records = store();
    const result = await lookupVoucherIfExists(FC, request, {
      arcaOnly: false,
      ...arca(wsfe().source),
      records,
    });

    expect(result).toMatchObject({ origin: { kind: 'arca' } });
    expect(records.saved.map((record) => record.numero)).toEqual([2]);
  });

  it('si ARCA contesta con un error, lo deja pasar: el selector lo usa para describeMissing', async () => {
    const error = new VoucherQueryError('600 ValidacionDeToken', { errores: [] }, 'Volvé a consultar.', '600');
    const { source } = wsfe(() => {
      throw error;
    });

    await expect(
      lookupVoucherIfExists(FC, request, { arcaOnly: false, ...arca(source), records: store() }),
    ).rejects.toBe(error);
  });
});
