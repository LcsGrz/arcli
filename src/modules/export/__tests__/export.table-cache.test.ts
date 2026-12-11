import { describe, expect, it, vi } from 'vitest';

import { ArcaDeadlineError } from '../../../lib/errors/deadline-error';
import { fakeExportGateway } from '../../../testing/arca-gateways';
import type { ExportGateway } from '../export.gateway';
import { cacheExportTables } from '../export.table-cache';

const TABLES = [
  'getActivities',
  'getCurrencies',
  'getDestinationCountries',
  'getDestinationCountryCuits',
  'getIncoterms',
  'getLanguages',
  'getSalesPoints',
  'getUnits',
] as const satisfies ReadonlyArray<keyof ExportGateway>;

const PASSED: ReadonlyArray<readonly [keyof ExportGateway, readonly unknown[]]> = [
  ['authorize', [{ Cbte_nro: 42 }]],
  ['checkPermit', ['26001EC01000123A', 202]],
  ['getLastRequestId', []],
  ['getLastVoucherNumber', [19, 3, 'emitir']],
  ['getQuotations', ['20260529']],
  ['getVoucher', [{ arcaType: 19, number: 7, pointOfSale: 3 }]],
];

const call = (gateway: ExportGateway, method: keyof ExportGateway, args: readonly unknown[]) =>
  (gateway[method] as (...values: readonly unknown[]) => Promise<unknown>)(...args);

it('cada llamada del gateway se recuerda o pasa tal cual, y ninguna falta', () => {
  expect(Object.keys(cacheExportTables(fakeExportGateway())).toSorted()).toEqual(
    [...TABLES, ...PASSED.map(([method]) => method), 'asking', 'failedTable', 'tableTimeouts'].toSorted(),
  );
});

describe.each(TABLES)('%s', (method) => {
  it('se consulta una vez: los pedidos simultáneos la comparten y los siguientes toman su respuesta', async () => {
    const gateway = fakeExportGateway();
    const cached = cacheExportTables(gateway);
    const [first, second] = await Promise.all([cached[method](), cached[method]()]);

    expect(second).toBe(first);
    expect(await cached[method]()).toBe(first);
    expect(gateway[method]).toHaveBeenCalledTimes(1);
  });

  it('un error no se guarda: lo reciben los pedidos simultáneos y el siguiente vuelve a consultar', async () => {
    const error = new Error('socket hang up');
    const query = vi.fn().mockRejectedValueOnce(error).mockResolvedValue([]);
    const cached = cacheExportTables(fakeExportGateway({ [method]: query }));

    expect(await Promise.allSettled([cached[method](), cached[method]()])).toEqual([
      { reason: error, status: 'rejected' },
      { reason: error, status: 'rejected' },
    ]);
    expect(await cached[method]()).toEqual([]);
    expect(await cached[method]()).toEqual([]);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('un plazo vencido de ARCA se guarda: los pedidos siguientes reciben el mismo error, sin volver a esperar', async () => {
    const error = new ArcaDeadlineError('ARCA', 30_000);
    const query = vi.fn().mockRejectedValueOnce(error).mockResolvedValue([]);
    const cached = cacheExportTables(fakeExportGateway({ [method]: query }));

    await expect(cached[method]()).rejects.toBe(error);
    await expect(cached[method]()).rejects.toBe(error);
    expect(query).toHaveBeenCalledTimes(1);
    expect(cached.tableTimeouts.log()).toHaveLength(2);
  });

  it('la pregunta (`asking`) olvida el plazo guardado de su tabla y vuelve a consultar; la vista previa, no', async () => {
    const error = new ArcaDeadlineError('ARCA', 30_000);
    const query = vi.fn().mockRejectedValueOnce(error).mockResolvedValue(['fila']);
    const cached = cacheExportTables(fakeExportGateway({ [method]: query }));

    await expect(cached[method]()).rejects.toBe(error);
    expect(await cached.asking[method]()).toEqual(['fila']);
    expect(await cached[method]()).toEqual(['fila']);
    expect(await cached.asking[method]()).toEqual(['fila']);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('`tableTimeouts.forget` borra el plazo guardado: la lectura siguiente vuelve a consultar', async () => {
    const query = vi.fn().mockRejectedValueOnce(new ArcaDeadlineError('ARCA', 30_000)).mockResolvedValue([]);
    const cached = cacheExportTables(fakeExportGateway({ [method]: query }));

    await expect(cached[method]()).rejects.toThrow(ArcaDeadlineError);
    cached.tableTimeouts.forget();
    expect(await cached[method]()).toEqual([]);
    expect(await cached[method]()).toEqual([]);
    expect(query).toHaveBeenCalledTimes(2);
    expect(cached.tableTimeouts.log()).toHaveLength(1);
  });

  it('un login vencido (WSAA) no se guarda: no es de la tabla', async () => {
    const error = new ArcaDeadlineError('WSAA', 60_000);
    const query = vi.fn().mockRejectedValueOnce(error).mockResolvedValue([]);
    const cached = cacheExportTables(fakeExportGateway({ [method]: query }));

    await expect(cached[method]()).rejects.toBe(error);
    expect(await cached[method]()).toEqual([]);
    expect(query).toHaveBeenCalledTimes(2);
    expect(cached.tableTimeouts.log()).toEqual([]);
  });
});

it('el registro de plazos vencidos nombra cada tabla, como los avisos', async () => {
  const cached = cacheExportTables(
    fakeExportGateway({
      getActivities: vi.fn().mockRejectedValue(new ArcaDeadlineError('ARCA', 30_000)),
      getLanguages: vi.fn().mockRejectedValue(new ArcaDeadlineError('ARCA', 30_000)),
    }),
  );

  await expect(cached.getLanguages()).rejects.toThrow(ArcaDeadlineError);
  await expect(cached.getActivities()).rejects.toThrow(ArcaDeadlineError);
  await expect(cached.getLanguages()).rejects.toThrow(ArcaDeadlineError);
  expect(cached.tableTimeouts.log()).toEqual(['idiomas', 'actividades', 'idiomas']);
});

it('la pregunta de una tabla no olvida el plazo guardado de otra', async () => {
  const error = new ArcaDeadlineError('ARCA', 30_000);
  const languages = vi.fn().mockRejectedValueOnce(error).mockResolvedValue([]);
  const cached = cacheExportTables(fakeExportGateway({ getLanguages: languages }));

  await expect(cached.getLanguages()).rejects.toBe(error);
  await cached.asking.getUnits();
  await expect(cached.getLanguages()).rejects.toBe(error);
  expect(languages).toHaveBeenCalledTimes(1);
});

it('`asking` pasa tal cual lo que no es una tabla', async () => {
  const gateway = fakeExportGateway();
  const cached = cacheExportTables(gateway);

  await cached.asking.getLastRequestId();
  await cached.asking.getQuotations('20260529');
  expect(gateway.getLastRequestId).toHaveBeenCalledTimes(1);
  expect(gateway.getQuotations).toHaveBeenCalledWith('20260529');
});

it('otro caché vuelve a consultar la tabla que no contestó a tiempo', async () => {
  const query = vi.fn().mockRejectedValueOnce(new ArcaDeadlineError('ARCA', 30_000)).mockResolvedValue([]);
  const gateway = fakeExportGateway({ getActivities: query });

  await expect(cacheExportTables(gateway).getActivities()).rejects.toThrow(ArcaDeadlineError);
  expect(await cacheExportTables(gateway).getActivities()).toEqual([]);
});

it('otro caché vuelve a consultar', async () => {
  const gateway = fakeExportGateway();

  await cacheExportTables(gateway).getUnits();
  await cacheExportTables(gateway).getUnits();
  expect(gateway.getUnits).toHaveBeenCalledTimes(2);
});

it.each(PASSED)('%s pasa siempre, con sus datos y su respuesta', async (method, args) => {
  const answers = [Promise.resolve('a'), Promise.resolve('b')];
  const query = vi.fn().mockReturnValueOnce(answers[0]).mockReturnValueOnce(answers[1]);
  const cached = cacheExportTables(fakeExportGateway({ [method]: query }));

  expect(await call(cached, method, args)).toBe('a');
  expect(await call(cached, method, args)).toBe('b');
  expect(query.mock.calls).toEqual([args, args]);
});

it('todas las llamadas conservan el `this` del gateway', async () => {
  const methods = [...TABLES, ...PASSED.map(([method]) => method)];
  const seen: unknown[] = [];
  const gateway = Object.fromEntries(
    methods.map((method) => [
      method,
      async function (this: unknown) {
        seen.push(this);
      },
    ]),
  ) as unknown as ExportGateway;
  const cached = cacheExportTables(gateway);

  for (const method of methods) {
    await call(cached, method, []);
  }

  expect(seen).toHaveLength(methods.length);
  expect(seen.every((self) => self === gateway)).toBe(true);
});

describe('failedTable', () => {
  it('dice qué tabla falló con ese mismo error, de ahora o del plazo vencido guardado', async () => {
    const fast = new Error('socket hang up');
    const late = new ArcaDeadlineError('ARCA', 30_000);
    const cached = cacheExportTables(
      fakeExportGateway({
        getIncoterms: vi.fn().mockRejectedValue(fast),
        getUnits: vi.fn().mockRejectedValue(late),
      }),
    );

    await expect(cached.getIncoterms()).rejects.toBe(fast);
    await expect(cached.getUnits()).rejects.toBe(late);
    // El guardado se recibe sin consultar: es el mismo error.
    await expect(cached.getUnits()).rejects.toBe(late);

    expect(cached.failedTable(fast)).toBe('incoterms');
    expect(cached.failedTable(late)).toBe('unidades de medida');
    // Otro error con el mismo texto no es de la tabla.
    expect(cached.failedTable(new Error('socket hang up'))).toBeUndefined();
    expect(cached.failedTable(undefined)).toBeUndefined();
  });

  it('una tabla que después contestó ya no es la del error', async () => {
    const error = new Error('socket hang up');
    const cached = cacheExportTables(fakeExportGateway({ getLanguages: vi.fn().mockRejectedValueOnce(error) }));

    await expect(cached.getLanguages()).rejects.toBe(error);
    await cached.getLanguages();

    expect(cached.failedTable(error)).toBeUndefined();
  });
});
