import { describe, expect, it } from 'vitest';

import type { LastNumber, PeriodBoundary } from '../../vouchers/voucher-record-store';
import { findMissingVouchers } from '../period-vouchers.missing';

/** Los bordes del período que los tests del comando no recorren: cuándo vale lo que dijo ARCA y qué comando va. */

const NOVEMBER = { desde: '2026-11-01', hasta: '2026-11-30' };
const TODAY = '20261215';

/** Las A del punto de venta 3 con esos números, en noviembre; la serie E, con `tipo` 19. */
function missing(
  numbers: readonly number[],
  {
    boundary,
    last,
    periodo = NOVEMBER,
    tipo = 1,
  }: {
    readonly boundary?: Omit<PeriodBoundary, 'puntoVenta' | 'tipo'>;
    readonly last?: Pick<LastNumber, 'consultadoEl' | 'numero'>;
    readonly periodo?: typeof NOVEMBER;
    readonly tipo?: number;
  } = {},
) {
  const series = { puntoVenta: 3, tipo };

  return findMissingVouchers(
    {
      boundaries: [{ ...series, ...boundary }],
      lastNumbers: last ? [{ ...series, ...last }] : [],
      periodo,
      records: numbers.map((numero) => ({ ...series, fecha: '2026-11-10', numero })),
    },
    TODAY,
  ).map(({ comando, desde, hasta }) => ({ comando, desde, hasta }));
}

describe('findMissingVouchers: el final de un período terminado', () => {
  it('ARCA dijo que el último es ese después del último día: está entero', () => {
    expect(missing([1], { last: { consultadoEl: '2026-12-01T15:00:00Z', numero: 1 } })).toEqual([]);
  });

  it('dicho a las 23:30 argentinas del último día (ya 1/12 en UTC), no alcanza', () => {
    expect(missing([1], { last: { consultadoEl: '2026-12-01T02:30:00Z', numero: 1 } })).toEqual([
      { comando: 'arcli ultimos fa --pv 3', desde: 2, hasta: null },
    ]);
  });

  it('ARCA dijo uno mayor: pide hasta ese', () => {
    expect(missing([1], { last: { consultadoEl: '2026-11-20T15:00:00Z', numero: 4 } })).toEqual([
      { comando: 'arcli ultimos fa --pv 3 --cantidad 4', desde: 2, hasta: 4 },
    ]);
  });

  it('el siguiente guardado no es el contiguo: pide los del medio', () => {
    expect(missing([1], { boundary: { next: { fecha: '2026-12-05', numero: 3 } } })).toEqual([
      { comando: 'arcli consultar fa 2 --pv 3', desde: 2, hasta: 2 },
    ]);
  });
});

describe('findMissingVouchers: sin ninguno del período', () => {
  it('el de antes y el de después son contiguos: no hubo', () => {
    const boundary = { next: { fecha: '2026-12-05', numero: 8 }, previous: { fecha: '2026-10-05', numero: 7 } };

    expect(missing([], { boundary })).toEqual([]);
  });

  it('solo hay de después: pide el anterior al primero', () => {
    expect(missing([], { boundary: { next: { fecha: '2026-12-05', numero: 57 } } })).toEqual([
      { comando: 'arcli consultar fa 56 --pv 3', desde: 56, hasta: 56 },
    ]);
  });

  it('solo hay de antes: no se sabe', () => {
    expect(missing([], { boundary: { previous: { fecha: '2026-10-05', numero: 7 } } })).toEqual([
      { comando: 'arcli ultimos fa --pv 3', desde: 8, hasta: null },
    ]);
  });
});

describe('findMissingVouchers: la E', () => {
  const E = { boundary: { previous: { fecha: '2026-10-15', numero: 4 } }, tipo: 19 };

  it('terminado y sin el siguiente: pide el último', () => {
    expect(missing([5], E)).toEqual([{ comando: 'arcli ultimos fe --pv 3', desde: 6, hasta: null }]);
  });

  it.each([
    ['sin preguntar', undefined, []],
    [
      'con uno mayor de ARCA',
      { consultadoEl: '2026-12-14T15:00:00Z', numero: 7 },
      [{ comando: 'arcli ultimos fe --pv 3 --cantidad 3', desde: 6, hasta: 7 }],
    ],
  ])('un período abierto, %s', (_name, last, expected) => {
    expect(missing([5], { ...E, last, periodo: { desde: '2026-11-01', hasta: '2026-12-15' } })).toEqual(expected);
  });

  it('en un período abierto, sin nada guardado y con un último de ARCA: pide desde el 1', () => {
    expect(
      missing([], {
        last: { consultadoEl: '2026-12-14T15:00:00Z', numero: 2 },
        periodo: { desde: '2026-12-01', hasta: '2026-12-31' },
        tipo: 19,
      }),
    ).toEqual([{ comando: 'arcli ultimos fe --pv 3 --cantidad 3', desde: 1, hasta: 2 }]);
  });
});
