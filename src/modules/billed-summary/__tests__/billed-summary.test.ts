import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import { monotributoStatusOf } from '../billed-summary';
import { EXPERIMENTAL_NOTICE } from '../billed-summary.presenter';
import type { BilledSummary, BilledSummaryInput } from '../billed-summary.types';

import { arcaWith, jsonOf, limitOf, NOW, summaryOf, voucherC, voucherE } from './billed-summary.fixtures';

/** `arcli resumen`: lo que manda es que sin comprobar que están todos no hay tope, porcentaje ni resto. */

/** Dos C, una nota de crédito y una E en dólares, con lo de antes del período que confirma el principio. */
const COMPLETE = [
  voucherC(9, '2025-12-20'),
  voucherC(10, '2026-01-05'),
  voucherC(11, '2026-08-03', { totalCentavos: 12_345_678 }),
  voucherC(1, '2026-08-04', { tipo: 13, totalCentavos: 2_345_677 }),
  voucherE(1, '2026-09-10', { totalCentavos: 100_033 }),
];

/** USD 1.000,33 a 1450,50. */
const EXPORT_CENTS = 145_097_867;
const TOTAL_CENTS = 10_000_000 + 12_345_678 - 2_345_677 + EXPORT_CENTS;

function expectNoLimit(summary: BilledSummary, motivos: readonly string[]): void {
  const json = jsonOf(summary);

  expect(summary.limite).toBeUndefined();
  expect(json).toMatchObject({
    categoria: null,
    completo: false,
    porcentaje: null,
    resto: null,
    sinTope: 'incompleto',
    tope: null,
    topeOrigen: null,
  });
  expect(json.faltantes.map(({ motivo }) => motivo)).toEqual(motivos);
  expect(json.faltantes.every(({ comando }) => comando.startsWith('arcli ') && !/[<>]/.test(comando))).toBe(true);
  expect(json.avisos[0]).toBe(EXPERIMENTAL_NOTICE);
  expect(json.avisos.join(' ')).toContain('parcial');
}

// Tests primero: pasan a `it` con la implementación.
describe('con todo comprobado', () => {
  it.fails(
    'suma en centavos enteros, con la nota de crédito restando y la E en pesos, y mide contra la D',
    async () => {
      const summary = await summaryOf(COMPLETE);
      const tope = limitOf('D');

      expect(summary).toMatchObject({
        cantidad: 4,
        completo: true,
        faltantes: [],
        limite: {
          categoria: 'D',
          origen: 'categoria',
          porcentaje: Math.floor((TOTAL_CENTS * 10_000) / tope) / 100,
          restoCentavos: tope - TOTAL_CENTS,
          topeCentavos: tope,
        },
        totalCentavos: TOTAL_CENTS,
      });
      expect(jsonOf(summary)).toMatchObject({
        resto: (tope - TOTAL_CENTS) / 100,
        sinTope: null,
        total: TOTAL_CENTS / 100,
      });
    },
  );

  it.fails('con `monotributo.tope`, ese tope, y lo dice', async () => {
    const summary = await summaryOf(COMPLETE, { configuredLimit: 5_000_000 });

    expect(summary.limite).toMatchObject({ origen: 'config', topeCentavos: 500_000_000 });
    expect(jsonOf(summary).avisos.join(' ')).toContain('monotributo.tope');
  });

  it.fails('pasado del tope, el resto es negativo', async () => {
    const summary = await summaryOf([voucherC(1, '2026-08-01', { totalCentavos: limitOf('D') + 150 })]);

    expect(summary.limite).toMatchObject({ porcentaje: 100, restoCentavos: -150 });
    expect(jsonOf(summary).resto).toBe(-1.5);
  });

  it.fails('un centavo antes del tope no llega a 100 %', async () => {
    const summary = await summaryOf([voucherC(1, '2026-08-01', { totalCentavos: limitOf('D') - 1 })]);

    expect(summary.limite).toMatchObject({ porcentaje: 99.99, restoCentavos: 1 });
  });

  it.fails('sin comprobantes: cero, con el tope entero', async () => {
    const summary = await summaryOf([]);

    expect(summary).toMatchObject({ cantidad: 0, completo: true, totalCentavos: 0 });
    expect(summary.limite).toMatchObject({ porcentaje: 0, restoCentavos: limitOf('D') });
    expect(jsonOf(summary).avisos[0]).toBe(EXPERIMENTAL_NOTICE);
  });

  it.fails('uno con fecha posterior a hoy no está en el total, pero gasta tope', async () => {
    const summary = await summaryOf([voucherC(1, '2026-12-01'), voucherC(2, '2026-12-28')]);

    expect(summary).toMatchObject({
      cantidad: 1,
      posteriores: { cantidad: 1, totalCentavos: 10_000_000 },
      totalCentavos: 10_000_000,
    });
    expect(summary.limite?.restoCentavos).toBe(limitOf('D') - 20_000_000);
  });

  it.fails('solo lee la base', async () => {
    const store = memoryVoucherRecordStore(COMPLETE);

    await summaryOf(COMPLETE, { store });

    expect(store.calls.filter((call) => call !== 'findByNumbers')).toEqual(['readPeriod', 'readPeriod']);
  });
});

describe('sin comprobar que están todos no hay tope', () => {
  const down = (): never => {
    throw new AppError('ARCA contestó cualquier cosa. Probá de nuevo.', { code: 'ARCA_LAST_VOUCHER_ERROR' });
  };
  const noRate = voucherE(1, '2026-09-10', { cotizacion: undefined });
  const cases: ReadonlyArray<
    readonly [string, readonly StoredVoucherRecord[], Partial<BilledSummaryInput>, readonly string[], object]
  > = [
    ['un hueco', [voucherC(1, '2026-02-01'), voucherC(3, '2026-03-01')], {}, ['numeracion'], { desde: 2, hasta: 2 }],
    ['el principio sin confirmar', [voucherC(10, '2026-02-01')], {}, ['numeracion'], { desde: 9, hasta: 9 }],
    [
      'ARCA informa un número mayor',
      [voucherC(1, '2026-02-01')],
      { arca: arcaWith([{ numero: 3, puntoVenta: 3, tipo: 11 }]) },
      ['numeracion'],
      { comando: 'arcli ultimos fc --pv 3 --cantidad 3', desde: 2, hasta: 3 },
    ],
    [
      'un tipo C que nunca se guardó',
      [],
      { arca: arcaWith([{ numero: 500, puntoVenta: 8, tipo: 15 }], [3, 8]) },
      ['numeracion'],
      { comando: 'arcli ultimos rc --pv 8 --cantidad 50', desde: 1, hasta: 500, puntoVenta: 8, tipoArca: 15 },
    ],
    [
      'falla la lista de puntos de venta',
      COMPLETE,
      { arca: { ...arcaWith(COMPLETE), pointsOfSale: down } },
      ['consulta-fallida'],
      { comando: 'arcli parametros puntos-venta', detalle: 'ARCA contestó cualquier cosa', puntoVenta: null },
    ],
    [
      'falla el último número de una serie',
      COMPLETE,
      {
        arca: {
          ...arcaWith(COMPLETE),
          lastNumber: async (series) => (series.tipo === 212 ? down() : arcaWith(COMPLETE).lastNumber(series)),
        },
      },
      ['consulta-fallida'],
      { comando: 'arcli ultimos ndec --pv 3', tipoArca: 212 },
    ],
    [
      'nadie confirmó lo de la web',
      COMPLETE,
      { confirmation: 'sin-preguntar' },
      ['sin-confirmar'],
      { comando: 'arcli resumen --todo-importado' },
    ],
    [
      'falta importar',
      COMPLETE,
      { confirmation: 'falta-importar' },
      ['sin-confirmar'],
      { comando: 'arcli comprobantes importar emitidos.csv' },
    ],
    [
      'una E sin cotización',
      [noRate],
      {},
      ['sin-cotizacion'],
      { comando: 'arcli consultar fe 1 --pv 4 --arca', desde: 1, tipoArca: 19 },
    ],
    [
      'uno sin total',
      [voucherC(1, '2026-02-01', { totalCentavos: 0 })],
      {},
      ['sin-total'],
      { comando: 'arcli consultar fc 1 --pv 3 --arca' },
    ],
    ['testing', COMPLETE, { environment: 'testing' }, ['testing'], { comando: 'arcli resumen --produccion' }],
  ];

  it.fails.each(cases)('%s', async (_name, records, changes, motivos, gap) => {
    const summary = await summaryOf(records, changes);

    expectNoLimit(summary, motivos);
    expect(jsonOf(summary).faltantes[0]).toMatchObject(gap);
  });

  it.fails('el borde de la E: con la anterior lejos del período alcanza; sin ella, la pide', async () => {
    const both = [voucherE(4, '2025-11-01'), voucherE(5, '2026-03-01')];

    expect((await summaryOf(both)).completo).toBe(true);
    expectNoLimit(await summaryOf(both.slice(1)), ['numeracion']);
  });

  it.fails('sin conexión, pregunta poco y lo dice una vez', async () => {
    let asked = 0;
    const summary = await summaryOf(COMPLETE, {
      arca: {
        lastNumber: async () => {
          asked += 1;
          throw new Error('connect ECONNREFUSED 127.0.0.1:443');
        },
        pointsOfSale: async () => [1, 2, 3],
      },
    });

    // Las cuatro que van juntas, y la E, que es de otro servicio.
    expect(asked).toBeLessThanOrEqual(8);
    expectNoLimit(summary, ['consulta-fallida', 'consulta-fallida']);
  });

  it.fails('los comandos llevan el entorno cuando no es el de la config', async () => {
    const summary = await summaryOf([voucherC(2, '2026-02-01')], {
      commandEnvironment: 'produccion',
      confirmation: 'sin-preguntar',
    });

    expect(summary.faltantes.map(({ comando }) => comando)).toEqual([
      'arcli consultar fc 1 --pv 3 --produccion',
      'arcli resumen --todo-importado --produccion',
    ]);
  });

  it.fails('propiedad: si falta cualquiera de los del período, nunca hay tope', async () => {
    const issued = fc
      .record({
        c: fc.integer({ max: 12, min: 1 }),
        credit: fc.integer({ max: 4, min: 0 }),
        e: fc.integer({ max: 5, min: 0 }),
        first: fc.integer({ max: 40, min: 1 }),
        receipts: fc.integer({ max: 4, min: 0 }),
      })
      .map(({ c, credit, e, first, receipts }) => {
        const dated = (count: number, make: (index: number, fecha: string) => StoredVoucherRecord) =>
          Array.from({ length: count }, (_, index) =>
            make(index, `2026-${String(1 + Math.floor((index * 11) / count)).padStart(2, '0')}-${10 + (index % 15)}`),
          );

        return {
          inPeriod: [
            ...dated(c, (index, fecha) => voucherC(first + index, fecha)),
            ...dated(credit, (index, fecha) => voucherC(1 + index, fecha, { tipo: 13 })),
            ...dated(receipts, (index, fecha) => voucherC(1 + index, fecha, { puntoVenta: 7, tipo: 15 })),
            ...dated(e, (index, fecha) => voucherE(1 + index, fecha)),
          ],
          previous: first === 1 ? [] : [voucherC(first - 1, '2025-12-01')],
        };
      });

    await fc.assert(
      fc.asyncProperty(issued, fc.nat(), async ({ inPeriod, previous }, pick) => {
        const all = [...previous, ...inPeriod];
        // ARCA tiene todos; el punto de venta 7 lo lista aunque acá no haya ninguno.
        const arca = arcaWith(all, [3, 7]);
        const missing = inPeriod[pick % inPeriod.length];

        expect((await summaryOf(all, { arca })).limite, 'con todos').toBeDefined();

        // La E solo se sabe que falta si hay otra guardada: el resto lo afirma la persona.
        fc.pre(missing?.tipo !== 19 || inPeriod.filter(({ tipo }) => tipo === 19).length > 1);

        const summary = await summaryOf(
          all.filter((one) => one !== missing),
          { arca },
        );

        expect(summary.completo).toBe(false);
        expect(jsonOf(summary)).toMatchObject({ porcentaje: null, resto: null, tope: null });
      }),
      { numRuns: 150 },
    );
  });
});

describe('lo hecho en la web de ARCA, importado', () => {
  const web = [voucherC(4, '2025-06-01'), voucherC(5, '2026-02-01')].map((record) => ({
    ...record,
    fuente: 'importado',
    puntoVenta: 2,
  }));

  it.fails.each([false, true])(
    'si el web service no lo conoce y la persona lo confirma, está completo (anterior: %s)',
    async (anterior) => {
      const summary = await summaryOf(web, { anterior, arca: arcaWith([]) });

      expect(summary).toMatchObject({ cantidad: 1, completo: true });
    },
  );

  it.fails('un hueco se trae importando', async () => {
    const summary = await summaryOf(web.slice(1), { arca: arcaWith([]) });

    expectNoLimit(summary, ['numeracion']);
    expect(summary.faltantes[0]?.comando).toBe('arcli comprobantes importar emitidos.csv');
  });

  it.fails('si ARCA contesta con un error, no está completo', async () => {
    const summary = await summaryOf(web, {
      arca: {
        lastNumber: async ({ puntoVenta }) => {
          if (puntoVenta === 2) {
            throw new AppError('11002 El punto de venta no está habilitado.', { code: 'ARCA_LAST_VOUCHER_ERROR' });
          }

          return 0;
        },
        pointsOfSale: async () => [3],
      },
    });

    expectNoLimit(summary, ['consulta-fallida']);
  });
});

describe('el padrón', () => {
  const taxpayer = {
    activities: [],
    address: null,
    cuit: 20111111112,
    ivaCondition: 'responsable-monotributo',
    keyStatus: 'ACTIVO',
    monotributoCategory: 'D',
    monotributoCategoryLetter: 'D',
    monotributoCategorySince: '202602',
    name: 'PRUEBA',
    notices: [],
    personType: 'fisica',
    taxes: [],
  } as const;

  it.fails('se lee sin adivinar', () => {
    expect(monotributoStatusOf(taxpayer)).toEqual({ desde: '202602', kind: 'monotributista', letter: 'D' });
    expect(monotributoStatusOf({ ...taxpayer, ivaCondition: 'sujeto-exento' })).toEqual({
      condicion: 'sujeto-exento',
      kind: 'no-monotributista',
    });
    expect(monotributoStatusOf({ ...taxpayer, monotributoCategoryLetter: null })).toEqual({ kind: 'desconocida' });
    expect(monotributoStatusOf({ ...taxpayer, ivaCondition: null })).toEqual({ kind: 'desconocida' });
    expect(monotributoStatusOf(null)).toEqual({ kind: 'desconocida' });
  });

  it.fails.each([
    ['responsable-inscripto', 'responsable inscripto'],
    ['sujeto-exento', 'exento'],
  ] as const)('%s: el total, sin tope', async (condicion, name) => {
    const json = jsonOf(await summaryOf(COMPLETE, { status: async () => ({ condicion, kind: 'no-monotributista' }) }));

    expect(json).toMatchObject({ completo: true, sinTope: 'no-monotributista', tope: null, total: TOTAL_CENTS / 100 });
    expect(json.avisos.join(' ')).toContain(`figurás como ${name}`);
  });

  it.fails('si falla, el total sin tope y el motivo, aunque haya `monotributo.tope`', async () => {
    const json = jsonOf(
      await summaryOf(COMPLETE, {
        configuredLimit: 1000,
        status: async () => ({ detalle: 'sin conexión', kind: 'desconocida' }),
      }),
    );

    expect(json).toMatchObject({ completo: true, resto: null, sinTope: 'categoria-desconocida', tope: null });
    expect(json.avisos.join(' ')).toContain('sin conexión');
  });

  it.fails.each([
    ['202508', false],
    ['202601', true],
    ['202612', true],
  ])('la categoría desde %s: avisa que puede tener que proyectar: %s', async (desde, warns) => {
    const summary = await summaryOf(COMPLETE, {
      status: async () => ({ desde, kind: 'monotributista', letter: 'D' }),
    });

    expect(jsonOf(summary).avisos.some((notice) => notice.includes('proyectar'))).toBe(warns);
  });
});

describe('la exclusión, con los últimos 12 meses corridos', () => {
  const nearK = Math.ceil(limitOf('K') * 0.9);
  /** Del 28/12/2025: adentro de los 12 meses corridos y afuera del período. */
  const big = (totalCentavos: number) => voucherC(1, '2025-12-28', { totalCentavos });

  it.fails('avisa desde el 90 % del tope de la K', async () => {
    const at = async (cents: number) =>
      (await summaryOf([big(cents - 10_000_000), voucherC(2, '2026-05-01')])).exclusion;

    expect(await at(nearK - 1)).toBeUndefined();
    expect(await at(nearK)).toMatchObject({
      cantidad: 2,
      categoria: 'K',
      desde: '2025-12-24',
      hasta: '2026-12-23',
      totalCentavos: nearK,
    });
  });

  it.fails('si falta algo de esos 12 meses, no dice nada de ellos', async () => {
    const summary = await summaryOf([voucherC(5, '2025-12-28', { totalCentavos: nearK }), voucherC(6, '2026-05-01')]);

    expect(summary.completo).toBe(true);
    expect(summary.exclusion).toBeUndefined();
  });
});

it.fails.each([
  ['2026-12-23', undefined],
  ['2027-01-10', { comando: 'arcli resumen --anterior', desde: '2026-01-01', hasta: '2026-12-31' }],
  ['2026-08-10', { comando: 'arcli resumen --anterior', desde: '2025-07-01', hasta: '2026-06-30' }],
])('el %s nombra el período que ya cerró, si es época del trámite', async (day, cerrado) => {
  const now = new Date(`${day}T15:00:00Z`);

  expect((await summaryOf([], { now })).cerrado).toEqual(cerrado);
  expect((await summaryOf([], { anterior: true, now })).cerrado).toBeUndefined();
});

it.fails('--anterior: a los pocos días del cierre, ARCA confirma el final', async () => {
  const records = [voucherC(1, '2026-03-01'), voucherC(2, '2026-12-30')];
  const now = new Date('2027-01-03T15:00:00Z');

  expect(await summaryOf(records, { anterior: true, now })).toMatchObject({
    cantidad: 2,
    completo: true,
    periodo: { cierre: '2026-12-31', desde: '2026-01-01', hasta: '2026-12-31' },
  });
  expectNoLimit(
    await summaryOf(records, { anterior: true, arca: arcaWith([{ numero: 3, puntoVenta: 3, tipo: 11 }]), now }),
    ['numeracion'],
  );
});

it.fails('en testing no consulta ARCA ni el padrón', async () => {
  const fail = async (): Promise<never> => {
    throw new Error('No tenía que consultar.');
  };

  await summaryOf(COMPLETE, {
    arca: { lastNumber: fail, pointsOfSale: fail },
    environment: 'testing',
    now: NOW,
    status: fail,
  });
});
