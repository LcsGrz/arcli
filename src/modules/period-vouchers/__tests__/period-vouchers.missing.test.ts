import { describe, expect, it } from 'vitest';

import type { LastNumber, PeriodBoundary } from '../../vouchers/voucher-record-store';
import { checkPeriodNumbering, missingVouchersLookups } from '../period-vouchers.missing';

/** Los bordes del período que los tests del comando no recorren: cuándo vale lo que dijo ARCA y qué comando va. */

const NOVEMBER = { desde: '2026-11-01', hasta: '2026-11-30' };
const TODAY = '20261215';

interface Known {
  readonly boundary?: Omit<PeriodBoundary, 'puntoVenta' | 'tipo'>;
  readonly last?: Pick<LastNumber, 'consultadoEl' | 'numero'>;
  readonly periodo?: typeof NOVEMBER;
  readonly tipo?: number;
  readonly today?: string;
}

/** Las A del punto de venta 3 con esos números, en noviembre; la serie E, con `tipo` 19. */
function check(
  numbers: readonly number[],
  { boundary, last, periodo = NOVEMBER, tipo = 1, today = TODAY }: Known = {},
) {
  const series = { puntoVenta: 3, tipo };

  return checkPeriodNumbering(
    {
      boundaries: [{ ...series, ...boundary }],
      lastNumbers: last ? [{ ...series, ...last }] : [],
      periodo,
      records: numbers.map((numero) => ({ ...series, fecha: '2026-11-10', numero })),
    },
    today,
  );
}

const missing = (numbers: readonly number[], known?: Known) =>
  check(numbers, known).faltantes.map(({ comando, desde, hasta }) => ({ comando, desde, hasta }));

describe('checkPeriodNumbering: el final de un período terminado', () => {
  const ASKS_FOR_LAST = [{ comando: 'arcli ultimos fa --pv 3', desde: 2, hasta: null }];

  it.each([
    ['A, B y C', 1, 'fa'],
    ['la E', 19, 'fe'],
  ])('%s: vencido el plazo para fechar en el mes, lo que ARCA dijo antes no alcanza', (_name, tipo, shortcut) => {
    // El 3/12 todavía se podía emitir la 2 con fecha 30/11.
    const last = { consultadoEl: '2026-12-01T15:00:00Z', numero: 1 };

    expect(check([1], { last, tipo })).toMatchObject({
      completo: false,
      faltantes: [{ comando: `arcli ultimos ${shortcut} --pv 3`, desde: 2, hasta: null }],
    });
  });

  it.each([1, 19])('tipo %i: dicho desde el día siguiente al plazo (10 días), está entero', (tipo) => {
    const at = (consultadoEl: string) => check([1], { last: { consultadoEl, numero: 1 }, tipo }).completo;

    expect(at('2026-12-11T02:30:00Z'), 'el 10/12 a las 23:30 argentinas').toBe(false);
    expect(at('2026-12-11T15:00:00Z')).toBe(true);
  });

  it.each([1, 19])('tipo %i: con el plazo abierto no avisa, pero no se sabe si está entero', (tipo) => {
    const last = { consultadoEl: '2026-12-01T15:00:00Z', numero: 1 };

    expect(check([1], { last, tipo, today: '20261210' })).toEqual({ completo: false, faltantes: [] });
    // El primer día sin plazo ya hace falta preguntar de nuevo.
    expect(check([1], { last, tipo, today: '20261211' }).faltantes).toHaveLength(1);
  });

  it.each(['20261205', TODAY])('un último menor que el guardado quedó viejo: no cierra (hoy %s)', (today) => {
    const last = { consultadoEl: '2026-12-04T15:00:00Z', numero: 1 };

    expect(missing([1, 2], { last, today })).toEqual([{ comando: 'arcli ultimos fa --pv 3', desde: 3, hasta: null }]);
  });

  it('un último menor que el guardado, dicho después del plazo, tampoco cierra', () => {
    expect(missing([1, 2], { last: { consultadoEl: '2026-12-14T15:00:00Z', numero: 1 } })).toHaveLength(1);
  });

  it('el siguiente guardado es de después: no hace falta ARCA', () => {
    const boundary = { next: { fecha: '2026-12-01', fuente: 'arca', numero: 2 } };

    expect(check([1], { boundary })).toEqual({ completo: true, faltantes: [] });
  });

  it('un período abierto nunca está completo', () => {
    expect(check([1], { periodo: { desde: '2026-12-01', hasta: '2026-12-31' } })).toEqual({
      completo: false,
      faltantes: [],
    });
  });

  it('sin ningún tipo ni punto de venta conocido, no se sabe', () => {
    const nothing = { boundaries: [], lastNumbers: [], periodo: NOVEMBER, records: [] };

    expect(checkPeriodNumbering(nothing, TODAY)).toEqual({ completo: false, faltantes: [] });
  });

  it('dicho a las 23:30 argentinas del último día (ya 1/12 en UTC), no alcanza', () => {
    expect(missing([1], { last: { consultadoEl: '2026-12-01T02:30:00Z', numero: 1 }, today: '20261205' })).toEqual(
      ASKS_FOR_LAST,
    );
  });

  it('ARCA dijo uno mayor: pide hasta ese', () => {
    expect(missing([1], { last: { consultadoEl: '2026-11-20T15:00:00Z', numero: 4 } })).toEqual([
      { comando: 'arcli ultimos fa --pv 3 --cantidad 4', desde: 2, hasta: 4 },
    ]);
  });

  it('el siguiente guardado no es el contiguo: pide los del medio', () => {
    expect(missing([1], { boundary: { next: { fecha: '2026-12-05', fuente: 'arca', numero: 3 } } })).toEqual([
      { comando: 'arcli consultar fa 2 --pv 3', desde: 2, hasta: 2 },
    ]);
  });
});

describe('checkPeriodNumbering: sin ninguno del período', () => {
  it('el de antes y el de después son contiguos: no hubo', () => {
    const boundary = {
      next: { fecha: '2026-12-05', fuente: 'arca', numero: 8 },
      previous: { fecha: '2026-10-05', fuente: 'arca', numero: 7 },
    };

    expect(missing([], { boundary })).toEqual([]);
  });

  it('solo hay de después: pide el anterior al primero', () => {
    expect(missing([], { boundary: { next: { fecha: '2026-12-05', fuente: 'arca', numero: 57 } } })).toEqual([
      { comando: 'arcli consultar fa 56 --pv 3', desde: 56, hasta: 56 },
    ]);
  });

  it('solo hay de antes: no se sabe', () => {
    expect(missing([], { boundary: { previous: { fecha: '2026-10-05', fuente: 'arca', numero: 7 } } })).toEqual([
      { comando: 'arcli ultimos fa --pv 3', desde: 8, hasta: null },
    ]);
  });
});

describe('checkPeriodNumbering: el principio', () => {
  it.each([
    ['A, B y C', 1, 'fa', '2026-10-31'],
    ['la E', 19, 'fe', '2026-10-15'],
  ])('%s: faltan todos los que van entre el anterior guardado y el primero', (_name, tipo, shortcut, fecha) => {
    const boundary = {
      next: { fecha: '2026-12-14', fuente: 'arca', numero: 102 },
      previous: { fecha, fuente: 'arca', numero: 90 },
    };

    expect(missing([101], { boundary, tipo })).toEqual([
      { comando: expect.stringContaining(`arcli consultar ${shortcut}`), desde: 91, hasta: 100 },
    ]);
  });

  it('si falta uno solo, ese', () => {
    const boundary = {
      next: { fecha: '2026-12-01', fuente: 'arca', numero: 102 },
      previous: { fecha: '2026-10-31', fuente: 'arca', numero: 99 },
    };

    expect(missing([101], { boundary })).toEqual([
      { comando: 'arcli consultar fa 100 --pv 3', desde: 100, hasta: 100 },
    ]);
  });
});

describe('checkPeriodNumbering: la E', () => {
  const E = { boundary: { previous: { fecha: '2026-10-15', fuente: 'arca', numero: 4 } }, tipo: 19 };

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

  it('un último de ARCA menor que lo guardado no frena la búsqueda de los siguientes', () => {
    const series = { puntoVenta: 3, tipo: 19 };
    const [lookup] = missingVouchersLookups(
      {
        boundaries: [{ ...series, next: { fecha: '2026-12-02', fuente: 'arca', numero: 7 } }],
        lastNumbers: [{ ...series, consultadoEl: '2026-12-14T15:00:00Z', numero: 6 }],
        periodo: NOVEMBER,
        records: [5, 6].map((numero) => ({ ...series, fecha: '2026-11-28', numero })),
      },
      TODAY,
    );

    expect(lookup?.numeros).toContain(8);
  });
});

describe('checkPeriodNumbering: hasta dónde se puede buscar hacia atrás', () => {
  const floors = (numbers: readonly number[], known?: Known) =>
    check(numbers, known).faltantes.map(({ desde, haciaAtras }) => ({ desde, haciaAtras }));
  const next = { fecha: '2026-12-12', fuente: 'arca', numero: 102 };

  it.each([
    ['A, B y C', 1],
    ['la E', 19],
  ])('%s: con un anterior guardado, el principio no baja de ahí; sin ninguno, del 1', (_name, tipo) => {
    const previous = { fecha: '2026-01-10', fuente: 'arca', numero: 90 };

    expect(floors([101], { boundary: { next, previous }, tipo })).toEqual([{ desde: 91, haciaAtras: 91 }]);
    expect(floors([101], { boundary: { next }, tipo })).toEqual([{ desde: 100, haciaAtras: 1 }]);
  });

  it.each([1, 19])('tipo %i: sabiendo solo el último número, se busca desde ahí hasta el 1', (tipo) => {
    const last = { consultadoEl: '2026-12-14T15:00:00Z', numero: 500 };

    expect(floors([], { last, tipo, today: '20261205', periodo: NOVEMBER })).toEqual([{ desde: 1, haciaAtras: 1 }]);
  });
});
