import { describe, expect, it, vi } from 'vitest';

import type { SalesPoint } from '../../parameters/parameters';
import {
  configSalesPointOptions,
  CONFIGURED_SALES_POINT_NOTE,
  createSalesPointsCache,
  isEnabledSalesPoint,
  SALES_POINT_SERVICE_LABELS,
  type SalesPointFilter,
  salesPointOptions,
  type SalesPointsResult,
} from '../sales-points';

const point = (number: number, extra: Partial<SalesPoint> = {}): SalesPoint => ({
  blocked: false,
  emissionType: 'CAE - RECE',
  number,
  ...extra,
});

const WSFE: readonly SalesPoint[] = [
  point(2),
  point(3),
  point(5, { blocked: true }),
  point(6, { closedOn: '20250301' }),
  point(7),
];
const WSFEX: readonly SalesPoint[] = [
  point(4, { emissionType: 'CAE - WSFEX' }),
  point(7, { emissionType: 'CAE - WSFEX' }),
  point(8, { blocked: true, emissionType: 'CAE - WSFEX' }),
];

describe('createSalesPointsCache', () => {
  it('consulta cada servicio una sola vez, aunque se pida a la vez o en otro flujo', async () => {
    const wsfe = vi.fn(async () => WSFE);
    const wsfex = vi.fn(async () => WSFEX);
    const cache = createSalesPointsCache({ wsfe, wsfex });

    const [first, second]: SalesPointsResult[] = await Promise.all([cache.get('wsfe'), cache.get('wsfe')]);

    expect(first).toEqual({ ok: true, points: WSFE });
    expect(second).toEqual(first);
    expect(await cache.get('wsfe')).toEqual(first);
    expect(wsfe).toHaveBeenCalledTimes(1);
    expect(wsfex).not.toHaveBeenCalled();

    expect(await cache.get('wsfex')).toEqual({ ok: true, points: WSFEX });
    expect(await cache.get('wsfex')).toEqual({ ok: true, points: WSFEX });
    expect(wsfex).toHaveBeenCalledTimes(1);
  });

  it('una lista vacía se guarda: no es un error', async () => {
    const wsfe = vi.fn(async () => []);
    const cache = createSalesPointsCache({ wsfe, wsfex: vi.fn(async () => []) });

    expect(await cache.get('wsfe')).toEqual({ ok: true, points: [] });
    expect(await cache.get('wsfe')).toEqual({ ok: true, points: [] });
    expect(wsfe).toHaveBeenCalledTimes(1);
  });

  it('un error no se guarda y no rechaza: el pedido siguiente vuelve a consultar', async () => {
    const error = new Error('ECONNRESET');
    const wsfe = vi.fn<() => Promise<readonly SalesPoint[]>>().mockRejectedValueOnce(error).mockResolvedValue(WSFE);
    const cache = createSalesPointsCache({ wsfe, wsfex: vi.fn(async () => []) });

    expect(await Promise.all([cache.get('wsfe'), cache.get('wsfe')])).toEqual([
      { error, ok: false },
      { error, ok: false },
    ]);
    expect(await cache.get('wsfe')).toEqual({ ok: true, points: WSFE });
    expect(await cache.get('wsfe')).toEqual({ ok: true, points: WSFE });
    expect(wsfe).toHaveBeenCalledTimes(2);
  });

  it('un error antes de llegar a ARCA (sin certificado) también es un error que no se guarda', async () => {
    const error = new Error('Falta el certificado de testing.');
    const wsfex = vi
      .fn<() => Promise<readonly SalesPoint[]>>()
      .mockImplementationOnce(() => {
        throw error;
      })
      .mockResolvedValue(WSFEX);
    const cache = createSalesPointsCache({ wsfe: vi.fn(async () => []), wsfex });

    expect(await cache.get('wsfex')).toEqual({ error, ok: false });
    expect(await cache.get('wsfex')).toEqual({ ok: true, points: WSFEX });
  });
});

describe('isEnabledSalesPoint', () => {
  it('ni bloqueado ni de baja', () => {
    expect(isEnabledSalesPoint(point(3))).toBe(true);
    expect(isEnabledSalesPoint(point(3, { blocked: true }))).toBe(false);
    expect(isEnabledSalesPoint(point(3, { closedOn: '20250301' }))).toBe(false);
  });
});

describe('salesPointOptions', () => {
  it('al emitir, solo los habilitados, en el orden de ARCA y sin estado', () => {
    expect(salesPointOptions(WSFE, { include: 'enabled' })).toEqual([
      { configured: false, emissionType: 'CAE - RECE', number: 2, services: [], status: undefined },
      { configured: false, emissionType: 'CAE - RECE', number: 3, services: [], status: undefined },
      { configured: false, emissionType: 'CAE - RECE', number: 7, services: [], status: undefined },
    ]);
  });

  it('al buscar una factura, todos, con el estado de los que no están habilitados', () => {
    const include: SalesPointFilter = 'all';

    expect(salesPointOptions(WSFE, { include }).map(({ number, status }) => [number, status])).toEqual([
      [2, undefined],
      [3, undefined],
      [5, 'bloqueado'],
      [6, 'de baja desde 20250301'],
      [7, undefined],
    ]);
  });

  it('el de la config va primero y marcado, aunque esté de baja', () => {
    expect(salesPointOptions(WSFE, { configured: 7, include: 'enabled' }).map((option) => option.number)).toEqual([
      7, 2, 3,
    ]);
    expect(salesPointOptions(WSFE, { configured: 6, include: 'all' })[0]).toMatchObject({
      configured: true,
      number: 6,
      status: 'de baja desde 20250301',
    });
  });

  it('el de la config que no está en la lista no se agrega (se escribe)', () => {
    expect(salesPointOptions(WSFE, { configured: 9, include: 'enabled' }).some((option) => option.configured)).toBe(
      false,
    );
  });

  it('un número repetido es una sola fila; sin puntos, ninguna', () => {
    expect(salesPointOptions([point(3), point(3)], { include: 'all' })).toHaveLength(1);
    expect(salesPointOptions([], { include: 'all' })).toEqual([]);
  });
});

describe('configSalesPointOptions', () => {
  it('los textos de las marcas y de la nota del de la config', () => {
    expect(SALES_POINT_SERVICE_LABELS).toEqual({ wsfe: 'A, B y C', wsfex: 'Exportación (E)' });
    expect(CONFIGURED_SALES_POINT_NOTE).toBe('(el de tu configuración)');
  });

  it('junta los habilitados de WSFE y WSFEX por número, cada uno con para qué sirve', () => {
    expect(configSalesPointOptions({ wsfe: WSFE, wsfex: WSFEX })).toEqual([
      { configured: false, emissionType: 'CAE - RECE', number: 2, services: ['A, B y C'] },
      { configured: false, emissionType: 'CAE - RECE', number: 3, services: ['A, B y C'] },
      { configured: false, emissionType: 'CAE - WSFEX', number: 4, services: ['Exportación (E)'] },
      { configured: false, emissionType: 'CAE - RECE', number: 7, services: ['A, B y C', 'Exportación (E)'] },
    ]);
  });

  it('el de la config va primero y marcado', () => {
    expect(configSalesPointOptions({ wsfe: WSFE, wsfex: WSFEX }, 4).map((option) => option.number)).toEqual([
      4, 2, 3, 7,
    ]);
    expect(configSalesPointOptions({ wsfe: WSFE, wsfex: WSFEX }, 4)[0]?.configured).toBe(true);
  });

  it('con un servicio sin puntos (o que falló), solo los del otro', () => {
    expect(configSalesPointOptions({ wsfe: [], wsfex: WSFEX }).map((option) => option.number)).toEqual([4, 7]);
    expect(configSalesPointOptions({ wsfe: [], wsfex: [] })).toEqual([]);
  });
});
