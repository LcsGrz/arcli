import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import { monotributoStatusOf } from '../billed-summary';
import { describeSummaryGap, EXPERIMENTAL_NOTICE } from '../billed-summary.presenter';
import type { BilledSummary, BilledSummaryInput } from '../billed-summary.types';

import { arcaError, arcaWith, jsonOf, limitOf, NOW, summaryOf, voucherC, voucherE } from './billed-summary.fixtures';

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

describe('con todo comprobado', () => {
  it('suma en centavos enteros, con la nota de crédito restando y la E en pesos, y mide contra la D', async () => {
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
  });

  it('con `monotributo.tope`, ese tope, y lo dice', async () => {
    const summary = await summaryOf(COMPLETE, { configuredLimit: 5_000_000 });

    expect(summary.limite).toMatchObject({ origen: 'config', topeCentavos: 500_000_000 });
    expect(jsonOf(summary).avisos.join(' ')).toContain('monotributo.tope');
  });

  it('pasado del tope, el resto es negativo', async () => {
    const summary = await summaryOf([voucherC(1, '2026-08-01', { totalCentavos: limitOf('D') + 150 })]);

    expect(summary.limite).toMatchObject({ porcentaje: 100, restoCentavos: -150 });
    expect(jsonOf(summary).resto).toBe(-1.5);
  });

  it('un centavo antes del tope no llega a 100 %', async () => {
    const summary = await summaryOf([voucherC(1, '2026-08-01', { totalCentavos: limitOf('D') - 1 })]);

    expect(summary.limite).toMatchObject({ porcentaje: 99.99, restoCentavos: 1 });
  });

  it('sin comprobantes: cero, con el tope entero', async () => {
    const summary = await summaryOf([]);

    expect(summary).toMatchObject({ cantidad: 0, completo: true, totalCentavos: 0 });
    expect(summary.limite).toMatchObject({ porcentaje: 0, restoCentavos: limitOf('D') });
    expect(jsonOf(summary).avisos[0]).toBe(EXPERIMENTAL_NOTICE);
  });

  it('uno con fecha posterior a hoy no está en el total, pero gasta tope', async () => {
    const summary = await summaryOf([voucherC(1, '2026-12-01'), voucherC(2, '2026-12-28')]);

    expect(summary).toMatchObject({
      cantidad: 1,
      posteriores: { cantidad: 1, totalCentavos: 10_000_000 },
      totalCentavos: 10_000_000,
    });
    expect(summary.limite?.restoCentavos).toBe(limitOf('D') - 20_000_000);
  });

  it('solo lee la base', async () => {
    const store = memoryVoucherRecordStore(COMPLETE);

    await summaryOf(COMPLETE, { store });

    expect(store.calls.filter((call) => call !== 'findByNumbers')).toEqual(['readPeriod', 'readPeriod', 'readPeriod']);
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
      {
        comando: 'arcli comprobantes importar emitidos.csv',
        desde: 1,
        detalle: expect.stringContaining('del 1 al 500'),
        hasta: 500,
        puntoVenta: 8,
        tipoArca: 15,
      },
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

  it.each(cases)('%s', async (_name, records, changes, motivos, gap) => {
    const summary = await summaryOf(records, changes);

    expectNoLimit(summary, motivos);
    expect(jsonOf(summary).faltantes[0]).toMatchObject(gap);
  });

  it('el borde de la E: con la anterior lejos del período alcanza; sin ella, la pide', async () => {
    const both = [voucherE(4, '2025-11-01'), voucherE(5, '2026-03-01')];

    expect((await summaryOf(both)).completo).toBe(true);
    expectNoLimit(await summaryOf(both.slice(1)), ['numeracion']);
  });

  it('sin conexión, pregunta poco y lo dice una vez', async () => {
    let asked = 0;
    const summary = await summaryOf(COMPLETE, {
      arca: {
        exportPointsOfSale: async () => {
          throw new Error('connect ECONNREFUSED 127.0.0.1:443');
        },
        lastNumber: async () => {
          asked += 1;
          throw new Error('connect ECONNREFUSED 127.0.0.1:443');
        },
        pointsOfSale: async () => [1, 2, 3],
      },
    });

    // Las cuatro que van juntas; a la E, que es de otro servicio, ya no se le pregunta.
    expect(asked).toBeLessThanOrEqual(4);
    expectNoLimit(summary, ['consulta-fallida', 'consulta-fallida']);
  });

  it('los comandos llevan el entorno cuando no es el de la config', async () => {
    const summary = await summaryOf([voucherC(2, '2026-02-01')], {
      commandEnvironment: 'produccion',
      confirmation: 'sin-preguntar',
    });

    expect(summary.faltantes.map(({ comando }) => comando)).toEqual([
      'arcli consultar fc 1 --pv 3 --produccion',
      'arcli resumen --todo-importado --produccion',
    ]);
  });

  it('propiedad: si falta cualquiera de los del período, nunca hay tope', async () => {
    const issued = fc
      .record({
        c: fc.integer({ max: 12, min: 1 }),
        credit: fc.integer({ max: 4, min: 0 }),
        e: fc.integer({ max: 5, min: 0 }),
        exportCredit: fc.integer({ max: 2, min: 0 }),
        first: fc.integer({ max: 40, min: 1 }),
        receipts: fc.integer({ max: 4, min: 0 }),
      })
      .map(({ c, credit, e, exportCredit, first, receipts }) => {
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
            ...dated(exportCredit, (index, fecha) => voucherE(1 + index, fecha, { tipo: 21 })),
          ],
          previous: first === 1 ? [] : [voucherC(first - 1, '2025-12-01')],
        };
      });

    await fc.assert(
      fc.property(issued, fc.nat(), async ({ inPeriod, previous }, pick) => {
        const all = [...previous, ...inPeriod];
        // ARCA tiene todos; el punto de venta 7 lo lista aunque acá no haya ninguno.
        const arca = arcaWith(all, [3, 7]);
        const missing = inPeriod[pick % inPeriod.length];

        expect((await summaryOf(all, { arca })).limite, 'con todos').toBeDefined();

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

  it.each([false, true])(
    'si el web service no lo conoce y la persona lo confirma, está completo (anterior: %s)',
    async (anterior) => {
      const summary = await summaryOf(web, { anterior, arca: arcaWith([]) });

      expect(summary).toMatchObject({ cantidad: 1, completo: true });
    },
  );

  it('un hueco se trae importando', async () => {
    const summary = await summaryOf(web.slice(1), { arca: arcaWith([]) });

    expectNoLimit(summary, ['numeracion']);
    expect(summary.faltantes[0]?.comando).toBe('arcli comprobantes importar emitidos.csv');
  });

  it('si faltan varios, dice de cuál a cuál', async () => {
    const [gap] = (
      await summaryOf([...web, { ...voucherC(9, '2026-03-01'), fuente: 'importado', puntoVenta: 2 }], {
        arca: arcaWith([]),
      })
    ).faltantes;

    expect(gap).toMatchObject({
      comando: 'arcli comprobantes importar emitidos.csv',
      detalle: expect.stringContaining('del 6 al 8'),
    });
  });

  /** El punto de venta 2 da ese error en todos los tipos; los demás no tienen nada. */
  const failingAt2 = (codigo: number, points: readonly number[] = [3]): BilledSummaryInput['arca'] => ({
    ...arcaWith([], [...points]),
    lastNumber: async ({ puntoVenta }) => {
      if (puntoVenta === 2) {
        throw arcaError(codigo);
      }

      return 0;
    },
  });

  it('si ARCA contesta con otro error, no está completo', async () => {
    expectNoLimit(await summaryOf(web, { arca: failingAt2(500) }), ['consulta-fallida']);
  });

  it.each([
    ['en curso', false, NOW],
    ['--anterior', true, NOW],
    ['--anterior, a los pocos días del cierre', true, new Date('2027-01-03T15:00:00Z')],
  ])('11002 y ARCA no lo lista (%s): el final lo cubre la confirmación', async (_name, anterior, now) => {
    const at = (confirmation: BilledSummaryInput['confirmation']) =>
      summaryOf(web, { anterior, arca: failingAt2(11002), confirmation, now });

    expect(await at('todo-importado')).toMatchObject({ cantidad: 1, completo: true, faltantes: [] });
    expectNoLimit(await at('sin-preguntar'), ['sin-confirmar']);
  });

  it('11002 y ARCA no lo lista: un hueco y el principio siguen contando, y no manda a `ultimos`', async () => {
    const records = [voucherC(5, '2026-02-01'), voucherC(7, '2026-03-01')].map((record) => ({
      ...record,
      puntoVenta: 2,
    }));
    const summary = await summaryOf(records, { arca: failingAt2(11002) });

    expectNoLimit(summary, ['numeracion', 'numeracion']);
    expect(summary.faltantes.map(({ comando }) => comando)).toEqual([
      'arcli comprobantes importar emitidos.csv',
      'arcli comprobantes importar emitidos.csv',
    ]);
  });

  it('11002 y no se sabe si ARCA lo lista: incompleto', async () => {
    const arca = {
      ...failingAt2(11002),
      pointsOfSale: async () => {
        throw arcaError(500);
      },
    };

    expectNoLimit(await summaryOf(web, { arca }), ['consulta-fallida', 'consulta-fallida']);
  });

  it('11002 en uno que ARCA sí lista: incompleto, con un solo faltante para todos sus tipos', async () => {
    const summary = await summaryOf([], { arca: failingAt2(11002, [2, 3]) });

    expectNoLimit(summary, ['consulta-fallida']);
    expect(jsonOf(summary).faltantes[0]).toMatchObject({
      comando: 'arcli parametros puntos-venta',
      puntoVenta: 2,
      tipoArca: null,
    });
    expect(summary.faltantes.map(describeSummaryGap)[0]).toContain('del pv 2');
  });

  it('lo de antes del período se trae con un archivo que empiece antes, no con el mismo', async () => {
    const summary = await summaryOf(web.slice(1), { arca: arcaWith([]) });

    expect(jsonOf(summary).faltantes[0]).toMatchObject({ detalle: expect.stringContaining('empiece antes'), hasta: 4 });
    expect(summary.faltantes.map(describeSummaryGap)[0]).toContain('empiece antes');
  });
});

describe('en una serie de la web, el último que ya estaba anotado', () => {
  const importedAt2 = (numero: number, fecha: string, tipo = 11) =>
    (tipo === 11 ? voucherC : voucherE)(numero, fecha, { fuente: 'importado', puntoVenta: 2 });
  const noted = (numero: number, tipo = 11) => ({
    consultadoEl: '2026-06-01T12:00:00.000Z',
    numero,
    puntoVenta: 2,
    tipo,
  });
  const rejectingAt2 = (): BilledSummaryInput['arca'] => ({
    ...arcaWith([]),
    lastNumber: async ({ puntoVenta }) => {
      if (puntoVenta === 2) {
        throw arcaError(11002);
      }

      return 0;
    },
  });

  describe.each([
    ['ARCA contesta 0', () => arcaWith([])],
    ['ARCA contesta 11002', rejectingAt2],
  ])('%s', (_name, arca) => {
    it.each([
      [11, false],
      [11, true],
      [19, false],
      [19, true],
    ])('si supera lo guardado, falta (tipo %i, anterior: %s)', async (tipo, anterior) => {
      const saved = [importedAt2(4, '2025-05-01', tipo), importedAt2(5, '2026-02-01', tipo)];
      const summary = await summaryOf(saved, { anterior, arca: arca(), lastNumbers: [noted(7, tipo)] });

      expectNoLimit(summary, ['numeracion']);
      expect(summary.faltantes).toMatchObject([
        { comando: 'arcli comprobantes importar emitidos.csv', desde: 6, hasta: 7, puntoVenta: 2, tipo },
      ]);
    });

    it.each([
      [11, false],
      [11, true],
      [19, false],
      [19, true],
    ])('sin ninguno guardado, faltan todos (tipo %i, anterior: %s)', async (tipo, anterior) => {
      const summary = await summaryOf([], { anterior, arca: arca(), lastNumbers: [noted(7, tipo)] });

      expectNoLimit(summary, ['numeracion']);
      expect(summary.faltantes[0]).toMatchObject({ desde: 1, puntoVenta: 2, tipo });
    });

    it.each([4, 5])('si es el %i, que no supera lo guardado, no cambia nada', async (numero) => {
      const saved = [importedAt2(4, '2025-05-01'), importedAt2(5, '2026-02-01')];

      for (const anterior of [false, true]) {
        const summary = await summaryOf(saved, { anterior, arca: arca(), lastNumbers: [noted(numero)] });

        expect(summary).toMatchObject({ completo: true, faltantes: [] });
      }
    });
  });
});

describe('la exportación se le pregunta a WSFEX, haya o no guardadas', () => {
  const onlyC = [voucherC(1, '2026-02-01')];
  const unauthorized = new AppError('No está autorizado.', { code: 'WSFEX_SERVICE_NOT_AUTHORIZED' });
  const failing = (error: Error, records: readonly StoredVoucherRecord[]) => ({
    ...arcaWith(records),
    exportPointsOfSale: async () => {
      throw error;
    },
  });

  it.each([19, 20, 21])('el tipo %i que solo tiene ARCA falta', async (tipo) => {
    const summary = await summaryOf(onlyC, {
      arca: arcaWith([...onlyC, { numero: 1, puntoVenta: 6, tipo }], [3], [6]),
    });

    expectNoLimit(summary, ['numeracion']);
    expect(jsonOf(summary).faltantes[0]).toMatchObject({ desde: 1, hasta: 1, puntoVenta: 6, tipoArca: tipo });
  });

  it('11002 en uno de exportación que ARCA sí lista: incompleto, aunque no esté entre los de A, B y C', async () => {
    const arca: BilledSummaryInput['arca'] = {
      ...arcaWith(onlyC, [3], [6]),
      lastNumber: async (series) => {
        if (series.puntoVenta === 6) {
          throw arcaError(11002);
        }

        return arcaWith(onlyC).lastNumber(series);
      },
    };
    const summary = await summaryOf(onlyC, { arca });

    expectNoLimit(summary, ['consulta-fallida']);
    expect(summary.faltantes[0]).toMatchObject({ comando: 'arcli parametros puntos-venta', puntoVenta: 6 });
  });

  it('sin puntos de venta de exportación no frena', async () => {
    expect((await summaryOf(onlyC, { arca: arcaWith(onlyC, [3], []) })).completo).toBe(true);
  });

  it('con el certificado sin autorizar y ninguna E guardada, no frena', async () => {
    expect((await summaryOf(onlyC, { arca: failing(unauthorized, onlyC) })).completo).toBe(true);
  });

  it('con el certificado sin autorizar y una E guardada, incompleto', async () => {
    expectNoLimit(await summaryOf(COMPLETE, { arca: failing(unauthorized, COMPLETE) }), ['consulta-fallida']);
  });

  describe('con el certificado sin autorizar y todas las E importadas, como las de la web', () => {
    const imported = [voucherE(4, '2025-05-01'), voucherE(5, '2026-03-01'), voucherE(6, '2026-04-01')].map(
      (record) => ({
        ...record,
        fuente: 'importado',
      }),
    );
    const at = (records: readonly StoredVoucherRecord[], changes: Partial<BilledSummaryInput> = {}) => {
      const asked: number[] = [];
      const arca = failing(unauthorized, records);

      return summaryOf(records, {
        arca: {
          ...arca,
          lastNumber: async (series) => {
            asked.push(series.tipo);

            return arca.lastNumber(series);
          },
        },
        ...changes,
      }).then((summary) => ({ asked, summary }));
    };

    it.each([false, true])(
      'el final lo cubre la confirmación, sin preguntarle a WSFEX (anterior: %s)',
      async (anterior) => {
        const { asked, summary } = await at(imported, { anterior });

        expect(summary).toMatchObject({ completo: true, faltantes: [] });
        expect(asked).not.toContain(19);
        expectNoLimit((await at(imported, { anterior, confirmation: 'sin-preguntar' })).summary, ['sin-confirmar']);
      },
    );

    it('un hueco sigue contando y se trae importando', async () => {
      const { summary } = await at(imported.filter(({ numero }) => numero !== 5));

      expectNoLimit(summary, ['numeracion']);
      expect(summary.faltantes[0]).toMatchObject({ comando: 'arcli comprobantes importar emitidos.csv', desde: 5 });
    });

    it('con una sola emitida con ARCLI, aunque sea en otro punto de venta, incompleto', async () => {
      const { summary } = await at([...imported, voucherE(1, '2026-05-01', { puntoVenta: 9 })]);

      expectNoLimit(summary, ['consulta-fallida']);
    });
  });

  it.each([
    ['un error de ARCA', new AppError('ARCA devolvió un error.', { code: 'ARCA_EXPORT_ERROR' })],
    ['el mismo texto con otro código', new AppError('No está autorizado.', { code: 'ARCA_EXPORT_ERROR' })],
    ['sin conexión', new Error('connect ECONNREFUSED 127.0.0.1:443')],
  ])('%s: incompleto, y dice que son los de exportación', async (_name, error) => {
    const summary = await summaryOf(onlyC, { arca: failing(error, onlyC) });

    expectNoLimit(summary, ['consulta-fallida']);
    expect(summary.faltantes.map(describeSummaryGap)[0]).toContain('puntos de venta de exportación');
  });
});

describe('el comando que trae lo que falta', () => {
  it('el principio se cierra con el pegado al período, aunque falten varios', async () => {
    const records = [voucherC(4, '2025-05-01'), voucherC(10, '2026-02-01'), voucherC(11, '2026-03-01')];
    const summary = await summaryOf(records);

    expect(summary.faltantes).toMatchObject([{ comando: 'arcli consultar fc 9 --pv 3', desde: 5, hasta: 9 }]);
    expect((await summaryOf([...records, voucherC(9, '2025-12-01')])).completo).toBe(true);
  });

  it('el principio, sin ninguno anterior guardado: el pegado al período y, si faltan más, aconseja importar', async () => {
    const [gap] = (await summaryOf([voucherC(500, '2026-02-01')])).faltantes;

    expect(gap).toMatchObject({ comando: 'arcli consultar fc 499 --pv 3', desde: 499, hasta: 499 });
    expect(gap?.detalle).toMatch(/Si faltan más de antes.*Mis Comprobantes/);
  });

  describe('si faltan varios y ningún comando los trae todos', () => {
    const IMPORT = 'arcli comprobantes importar emitidos.csv';
    const invoice = (numero: number) => ({ numero, puntoVenta: 3, tipo: 11 });
    const ends = [voucherC(117, '2025-05-01'), voucherC(118, '2026-02-01'), voucherC(160, '2026-03-01')];

    it('un hueco en el medio: importar, con los números que tiene que traer el archivo', async () => {
      const summary = await summaryOf(ends, { arca: arcaWith([invoice(170)]), commandEnvironment: 'produccion' });

      expect(jsonOf(summary).faltantes[0]).toMatchObject({
        comando: `${IMPORT} --produccion`,
        desde: 119,
        detalle: expect.stringContaining('del 119 al 159'),
        hasta: 159,
      });
      expect(summary.faltantes.map(describeSummaryGap)[0]).toBe(
        `facturas C 119 a 159 del pv 3: \`${IMPORT} --produccion\`. Bajá de Mis Comprobantes un archivo que incluya del 119 al 159`,
      );
    });

    it.each<[string, readonly StoredVoucherRecord[], number, readonly [number, number]]>([
      ['dos lejos del último', [voucherC(1, '2026-02-01'), voucherC(4, '2026-03-01')], 200, [2, 3]],
      ['los del final', [voucherC(1, '2026-02-01')], 52, [2, 52]],
      ['todos', [], 51, [1, 51]],
      ['el principio', [voucherC(200, '2025-05-01'), voucherC(300, '2026-02-01')], 300, [201, 299]],
    ])('%s: importar', async (_name, records, last, [desde, hasta]) => {
      const { faltantes } = await summaryOf(records, { arca: arcaWith([invoice(last)]) });

      expect(faltantes[0]).toMatchObject({
        comando: IMPORT,
        desde,
        detalle: expect.stringContaining(`del ${desde} al ${hasta}`),
        hasta,
      });
    });

    it.each<[string, readonly StoredVoucherRecord[], number, string]>([
      ['uno solo', [voucherC(1, '2026-02-01'), voucherC(3, '2026-03-01')], 200, 'arcli consultar fc 2 --pv 3'],
      ['`ultimos` llega', ends, 160, 'arcli ultimos fc --pv 3 --cantidad 43'],
      ['`ultimos` llega justo', [voucherC(1, '2026-02-01')], 51, 'arcli ultimos fc --pv 3 --cantidad 50'],
    ])('%s: el comando de siempre', async (_name, records, last, comando) => {
      const [gap] = (await summaryOf(records, { arca: arcaWith([invoice(last)]) })).faltantes;

      expect(gap).toMatchObject({ comando });
      expect(gap).not.toHaveProperty('detalle');
    });

    it('en la E no: el archivo no trae las que están en moneda extranjera', async () => {
      const { faltantes } = await summaryOf([voucherE(1, '2026-02-01'), voucherE(43, '2026-03-01')], {
        arca: arcaWith([{ numero: 100, puntoVenta: 4, tipo: 19 }]),
      });

      expect(faltantes[0]).toMatchObject({ comando: 'arcli consultar fe 2 --pv 4', desde: 2, hasta: 42 });
    });

    it('en testing no: no hay archivo', async () => {
      const { faltantes } = await summaryOf([voucherC(1, '2026-02-01'), voucherC(100, '2026-03-01')], {
        environment: 'testing',
        lastNumbers: [{ ...invoice(200), consultadoEl: NOW.toISOString() }],
      });
      const texts = faltantes.map(describeSummaryGap).join('\n');

      expect(texts).toContain('arcli consultar fc 2 --pv 3');
      expect(texts).not.toMatch(/importar|Mis Comprobantes/);
    });
  });

  it.each([
    [51, undefined],
    [52, expect.stringContaining('Si faltan más de antes')],
  ])('el principio en la %i, sin ninguno anterior: el consejo es %s', async (numero, detalle) => {
    const [gap] = (await summaryOf([voucherC(numero, '2026-02-01')])).faltantes;

    expect(gap?.detalle).toEqual(detalle);
  });

  it.each([
    [51, false],
    [52, true],
  ])('del 2 al %i: conviene importar: %s', async (hasta, advises) => {
    const summary = await summaryOf([voucherC(1, '2026-02-01')], {
      arca: arcaWith([{ numero: hasta, puntoVenta: 3, tipo: 11 }]),
    });

    expect(summary.faltantes.map(describeSummaryGap)[0]?.includes('Mis Comprobantes')).toBe(advises);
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

  it('se lee sin adivinar', () => {
    expect(monotributoStatusOf(taxpayer)).toEqual({ desde: '202602', kind: 'monotributista', letter: 'D' });
    expect(monotributoStatusOf({ ...taxpayer, ivaCondition: 'sujeto-exento' })).toEqual({
      condicion: 'sujeto-exento',
      kind: 'no-monotributista',
    });
    expect(monotributoStatusOf({ ...taxpayer, monotributoCategoryLetter: null })).toEqual({ kind: 'desconocida' });
    expect(monotributoStatusOf({ ...taxpayer, ivaCondition: null })).toEqual({ kind: 'desconocida' });
    expect(monotributoStatusOf(null)).toEqual({ kind: 'desconocida' });
  });

  it.each([
    ['responsable-inscripto', 'responsable inscripto'],
    ['sujeto-exento', 'exento'],
  ] as const)('%s: el total, sin tope', async (condicion, name) => {
    const json = jsonOf(await summaryOf(COMPLETE, { status: async () => ({ condicion, kind: 'no-monotributista' }) }));

    expect(json).toMatchObject({ completo: true, sinTope: 'no-monotributista', tope: null, total: TOTAL_CENTS / 100 });
    expect(json.avisos.join(' ')).toContain(`figurás como ${name}`);
  });

  it('si falla, el total sin tope y el motivo, aunque haya `monotributo.tope`', async () => {
    const json = jsonOf(
      await summaryOf(COMPLETE, {
        configuredLimit: 1000,
        status: async () => ({ detalle: 'sin conexión', kind: 'desconocida' }),
      }),
    );

    expect(json).toMatchObject({ completo: true, resto: null, sinTope: 'categoria-desconocida', tope: null });
    expect(json.avisos.join(' ')).toContain('sin conexión');
  });

  it.each([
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

  it('avisa desde el 90 % del tope de la K', async () => {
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

  it('pasado el tope de la K lo dice, sin afirmar que ya está excluido', async () => {
    const at = async (cents: number) =>
      jsonOf(await summaryOf([big(cents)])).avisos.find((notice) => notice.includes('categoría K')) ?? '';

    expect(await at(limitOf('K'))).not.toContain('Pasaste');
    expect(await at(limitOf('K') + 1)).toMatch(/Pasaste el tope de la categoría K.*Puede.*revisalo en ARCA/);
  });

  it('si falta algo de esos 12 meses, no dice nada de ellos', async () => {
    const summary = await summaryOf([voucherC(5, '2025-12-28', { totalCentavos: nearK }), voucherC(6, '2026-05-01')]);

    expect(summary.completo).toBe(true);
    expect(summary.exclusion).toBeUndefined();
  });
});

it.each([
  ['2026-12-23', undefined],
  ['2027-01-10', { comando: 'arcli resumen --anterior', desde: '2026-01-01', hasta: '2026-12-31' }],
  ['2026-08-10', { comando: 'arcli resumen --anterior', desde: '2025-07-01', hasta: '2026-06-30' }],
])('el %s nombra el período que ya cerró, si es época del trámite', async (day, cerrado) => {
  const now = new Date(`${day}T15:00:00Z`);

  expect((await summaryOf([], { now })).cerrado).toEqual(cerrado);
  expect((await summaryOf([], { anterior: true, now })).cerrado).toBeUndefined();
});

it('--anterior: a los pocos días del cierre, ARCA confirma el final', async () => {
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

it('en testing no consulta ARCA ni el padrón', async () => {
  const fail = async (): Promise<never> => {
    throw new Error('No tenía que consultar.');
  };

  await summaryOf(COMPLETE, {
    arca: { exportPointsOfSale: fail, lastNumber: fail, pointsOfSale: fail },
    environment: 'testing',
    now: NOW,
    status: fail,
  });
});
