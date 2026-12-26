import { describe, expect, it } from 'vitest';

import { summaryNotices } from '../billed-summary.presenter';

import { jsonOf, summaryOf, voucherC, voucherE } from './billed-summary.fixtures';

/**
 * La estimación de `arcli resumen`: en qué mes se pasaría el tope. Las cuentas están hechas a mano, en pesos, con la
 * tabla del 1/8/2026: C hasta 24.670.494,31; D, 30.628.651,43; E, 36.028.231,33; K, 126.610.838,75.
 */

/** Los 12 meses van del 1/1 al 31/12/2026; hay 9 completos y se promedian 6, de abril a septiembre. */
const OCTOBER = new Date('2026-10-15T15:00:00Z');

/** Una C por mes desde ese, de a tantos pesos; con 0, ese mes no se facturó. */
const monthly = (firstMonth: number, pesos: readonly number[], day = '10') =>
  pesos
    .map((amount, index) => ({ amount, month: String(firstMonth + index).padStart(2, '0') }))
    .filter(({ amount }) => amount > 0)
    .map(({ amount, month }, index) => voucherC(index + 1, `2026-${month}-${day}`, { totalCentavos: amount * 100 }));

const nineOf = (pesos: number) =>
  monthly(
    1,
    Array.from({ length: 9 }, () => pesos),
  );

type Records = Parameters<typeof summaryOf>[0];
type Changes = Parameters<typeof summaryOf>[1];

const projectionOf = async (records: Records, changes: Changes = {}) =>
  jsonOf(await summaryOf(records, { now: OCTOBER, ...changes })).proyeccion;

describe('la cuenta', () => {
  it('se pasa: el mes, el total y la categoría', async () => {
    // 9 × 3.000.000 = 27.000.000. Octubre, 30.000.000; noviembre, 33.000.000, y ahí pasa la D; diciembre, 36.000.000.
    expect(await projectionOf(nineOf(3_000_000))).toEqual({
      categoria: 'E',
      mesDelTope: '2026-11',
      mesesPromediados: 6,
      promedioMensual: 3_000_000,
      resultado: 'se-pasa',
      total: 36_000_000,
    });
  });

  it('no se pasa', async () => {
    // 9 × 2.000.000 + 3 × 2.000.000 = 24.000.000, que entra en la C.
    expect(await projectionOf(nineOf(2_000_000))).toEqual({
      categoria: 'C',
      mesDelTope: null,
      mesesPromediados: 6,
      promedioMensual: 2_000_000,
      resultado: 'no-se-pasa',
      total: 24_000_000,
    });
  });

  it.each([
    ['justo el tope no lo pasa', 36_000_000, 'no-se-pasa', null],
    ['un centavo menos de tope, sí, en diciembre', 35_999_999.99, 'se-pasa', '2026-12'],
  ])('%s', async (_name, configuredLimit, resultado, mesDelTope) => {
    expect(await projectionOf(nineOf(3_000_000), { configuredLimit })).toMatchObject({
      categoria: 'E',
      mesDelTope,
      resultado,
      total: 36_000_000,
    });
  });

  it('solo promedia los últimos 6 meses completos', async () => {
    // Enero a marzo, 1.000.000; abril a septiembre, 2.000.000. 15.000.000 + 3 × 2.000.000 = 21.000.000.
    const records = monthly(
      1,
      [1, 1, 1, 2, 2, 2, 2, 2, 2].map((millions) => millions * 1_000_000),
    );

    expect(await projectionOf(records)).toMatchObject({ promedioMensual: 2_000_000, total: 21_000_000 });
  });

  it('un mes sin facturar en el medio cuenta como 0', async () => {
    // Abril a septiembre: 3, 3, 0, 3, 3 y 0 millones = 12.000.000 / 6 = 2.000.000. 12.000.000 + 6.000.000.
    const records = monthly(4, [3_000_000, 3_000_000, 0, 3_000_000, 3_000_000, 0]);
    const before = voucherC(1, '2026-03-31', { puntoVenta: 5, totalCentavos: 100 });

    expect(await projectionOf([before, ...records])).toMatchObject({
      mesesPromediados: 6,
      promedioMensual: 2_000_000,
      total: 18_000_001,
    });
  });

  it('las notas de crédito restan del promedio', async () => {
    // (6 × 2.000.000 - 6.000.000) / 6 = 1.000.000. 18.000.000 - 6.000.000 + 3 × 1.000.000 = 15.000.000.
    const credit = voucherC(1, '2026-08-20', { tipo: 13, totalCentavos: 600_000_000 });

    expect(await projectionOf([...nineOf(2_000_000), credit])).toMatchObject({
      promedioMensual: 1_000_000,
      total: 15_000_000,
    });
  });

  it.each([
    // 18.000.000 - 12.000.000 y 18.000.000 - 15.000.000, sin sumarle nada.
    ['0', 1_200_000_000, 0, 6_000_000],
    ['negativo', 1_500_000_000, -500_000, 3_000_000],
  ])('con un promedio de %s no se pasa y no suma nada', async (_name, totalCentavos, promedioMensual, total) => {
    const credit = voucherC(1, '2026-08-20', { tipo: 13, totalCentavos });

    expect(await projectionOf([...nineOf(2_000_000), credit])).toMatchObject({
      mesDelTope: null,
      promedioMensual,
      resultado: 'no-se-pasa',
      total,
    });
  });

  it('si una nota de crédito con fecha de diciembre lo deja abajo del tope, no se pasa', async () => {
    // 18.000.000 - 12.000.000 en agosto (promedio 0) + 30.000.000 en octubre = 36.000.000; en diciembre, 26.000.000.
    const records = [
      ...nineOf(2_000_000),
      voucherC(1, '2026-08-20', { tipo: 13, totalCentavos: 1_200_000_000 }),
      voucherC(10, '2026-10-05', { totalCentavos: 3_000_000_000 }),
      voucherC(2, '2026-12-05', { tipo: 13, totalCentavos: 1_000_000_000 }),
    ];

    expect(await projectionOf(records)).toMatchObject({
      mesDelTope: null,
      promedioMensual: 0,
      resultado: 'no-se-pasa',
      total: 26_000_000,
    });
  });

  it('lo que está en otra moneda, en pesos con su cotización', async () => {
    // USD 1.000 × 1.450,50 = 1.450.500 por mes: 9 + 3 meses = 17.406.000.
    const records = Array.from({ length: 9 }, (_, index) => voucherE(index + 1, `2026-0${index + 1}-10`));

    expect(await projectionOf(records)).toMatchObject({ promedioMensual: 1_450_500, total: 17_406_000 });
  });
});

describe('el mes en curso y lo que ya tiene fecha', () => {
  it('al mes en curso le suma solo lo que falta para el promedio', async () => {
    // Con 500.000 en octubre, el total es el mismo que sin nada: 24.000.000.
    const records = [...nineOf(2_000_000), voucherC(10, '2026-10-02', { totalCentavos: 50_000_000 })];

    expect(await projectionOf(records)).toMatchObject({ promedioMensual: 2_000_000, total: 24_000_000 });
  });

  it('por encima del promedio, cuenta lo que ya facturó', async () => {
    // 18.000.000 + 5.000.000 en octubre + 2 × 2.000.000 = 27.000.000.
    const records = [...nineOf(2_000_000), voucherC(10, '2026-10-02', { totalCentavos: 500_000_000 })];

    expect(await projectionOf(records)).toMatchObject({ promedioMensual: 2_000_000, total: 27_000_000 });
  });

  it.each([
    ['menos que el promedio, no se suma dos veces', 50_000_000, 24_000_000],
    // 18.000.000 + octubre 2.000.000 + noviembre 5.000.000 + diciembre 2.000.000.
    ['más que el promedio, cuenta entero', 500_000_000, 27_000_000],
  ])('uno con fecha de noviembre: %s', async (_name, totalCentavos, total) => {
    expect(await projectionOf([...nineOf(2_000_000), voucherC(10, '2026-11-02', { totalCentavos })])).toMatchObject({
      promedioMensual: 2_000_000,
      total,
    });
  });

  const credit = (numero: number, fecha: string, pesos: number) =>
    voucherC(numero, fecha, { tipo: 13, totalCentavos: pesos * 100 });
  const invoice = (numero: number, fecha: string, pesos: number) =>
    voucherC(numero, fecha, { totalCentavos: pesos * 100 });

  it.each<[string, Records, number, number]>([
    // Promedio: (6 × 2.000.000 + 6.000.000) / 6. 18.000.000 + 6.000.000 - 6.000.000 + 3 × 3.000.000.
    [
      'anula en octubre una de septiembre',
      [invoice(10, '2026-09-20', 6_000_000), credit(1, '2026-10-03', 6_000_000)],
      3_000_000,
      27_000_000,
    ],
    // 18.000.000 + 3 × 2.000.000 - 1.000.000.
    ['con fecha de diciembre', [credit(1, '2026-12-05', 1_000_000)], 2_000_000, 23_000_000],
    // Octubre: 500.000 - 300.000 + 1.500.000 que faltan. 18.000.000 + 1.700.000 + 2 × 2.000.000.
    [
      'en un mes con facturas, debajo del promedio',
      [invoice(10, '2026-10-02', 500_000), credit(1, '2026-10-05', 300_000)],
      2_000_000,
      23_700_000,
    ],
    // Octubre: 5.000.000 - 1.000.000, y no falta nada. 18.000.000 + 4.000.000 + 2 × 2.000.000.
    [
      'en un mes con facturas, encima del promedio',
      [invoice(10, '2026-10-02', 5_000_000), credit(1, '2026-10-05', 1_000_000)],
      2_000_000,
      26_000_000,
    ],
  ])('una nota de crédito resta siempre: %s', async (_name, extra, promedioMensual, total) => {
    expect(await projectionOf([...nineOf(2_000_000), ...extra])).toMatchObject({
      mesDelTope: null,
      promedioMensual,
      resultado: 'no-se-pasa',
      total,
    });
  });

  it('si pasa el tope en noviembre y una nota de diciembre lo baja, cuenta el cierre', async () => {
    // Octubre, 20.000.000; noviembre, 22.000.000; diciembre, 24.000.000 - 6.000.000 = 18.000.000.
    const records = [...nineOf(2_000_000), credit(1, '2026-12-05', 6_000_000)];

    expect(await projectionOf(records, { configuredLimit: 21_000_000 })).toMatchObject({
      mesDelTope: null,
      resultado: 'no-se-pasa',
      total: 18_000_000,
    });
  });

  it('el último día del período solo queda ese mes', async () => {
    // Junio a noviembre, 2.000.000. 22.000.000 + 2.000.000 de diciembre.
    const records = monthly(
      1,
      Array.from({ length: 11 }, () => 2_000_000),
    );

    expect(await projectionOf(records, { now: new Date('2026-12-31T15:00:00Z') })).toMatchObject({
      mesesPromediados: 6,
      total: 24_000_000,
    });
  });

  it('el primer día del semestre, el período cruza el año', async () => {
    // Del 1/7/2026 al 30/6/2027: julio a diciembre, 6 × 3.000.000, y otros 6 meses. En mayo llega a 33.000.000.
    const records = monthly(
      7,
      Array.from({ length: 6 }, () => 3_000_000),
    );
    const before = voucherC(1, '2026-06-30', { puntoVenta: 5, totalCentavos: 100 });

    expect(await projectionOf([before, ...records], { now: new Date('2027-01-01T15:00:00Z') })).toMatchObject({
      mesDelTope: '2027-05',
      mesesPromediados: 6,
      total: 36_000_000,
    });
  });
});

describe('con el tope ya pasado o más allá de la categoría más alta', () => {
  it('ya pasado: sin mes, con la categoría', async () => {
    // 9 × 3.500.000 = 31.500.000, que ya pasa la D; al cierre, 42.000.000.
    expect(await projectionOf(nineOf(3_500_000))).toMatchObject({
      categoria: 'F',
      mesDelTope: null,
      resultado: 'ya-pasado',
      total: 42_000_000,
    });
  });

  it('pasa la K: sin categoría, y dice que queda afuera', async () => {
    // 12 × 11.000.000 = 132.000.000.
    const summary = await summaryOf(nineOf(11_000_000), { now: OCTOBER });

    expect(jsonOf(summary).proyeccion).toMatchObject({ categoria: null, total: 132_000_000 });
    expect(summaryNotices(summary).join(' ')).toContain('quedarías afuera del monotributo');
  });
});

describe('sin datos suficientes no estima y dice por qué', () => {
  it.each([
    ['sin comprobantes', [], 0],
    // Agosto ya había empezado: quedan septiembre, que está completo.
    ['desde agosto', monthly(8, [3_000_000, 3_000_000]), 1],
    // El primero es del 10/7: julio no cuenta entero.
    ['desde julio, empezado', monthly(7, [3_000_000, 3_000_000, 3_000_000]), 2],
  ])('%s', async (_name, records, mesesPromediados) => {
    const summary = await summaryOf(records, { now: OCTOBER });

    expect(jsonOf(summary).proyeccion).toEqual({
      categoria: null,
      mesDelTope: null,
      mesesPromediados,
      promedioMensual: null,
      resultado: 'pocos-meses',
      total: null,
    });
    expect(summaryNotices(summary).join(' ')).toContain('No se estima cómo terminás el período');
  });

  it('con 3 completos alcanza: el primero es del día 1', async () => {
    // Julio a septiembre: 9.000.000 / 3 = 3.000.000. 9.000.000 + 9.000.000.
    expect(await projectionOf(monthly(7, [3_000_000, 3_000_000, 3_000_000], '01'))).toMatchObject({
      mesesPromediados: 3,
      promedioMensual: 3_000_000,
      total: 18_000_000,
    });
  });

  it('uno de antes del período también dice desde cuándo factura', async () => {
    // En julio el período arranca en enero: con uno de diciembre, enero cuenta entero aunque su primero sea del 10.
    const records = [
      voucherC(1, '2025-12-20'),
      ...monthly(
        1,
        Array.from({ length: 6 }, () => 2_000_000),
      ).map((record) => ({
        ...record,
        numero: record.numero + 1,
      })),
    ];

    expect(await projectionOf(records, { now: new Date('2026-07-01T15:00:00Z') })).toMatchObject({
      mesesPromediados: 6,
      total: 24_000_000,
    });
  });
});

describe('la categoría empezó dentro del período', () => {
  const since = (desde: string): Changes => ({
    status: async () => ({ desde, kind: 'monotributista', letter: 'D' }),
  });

  it('sin nada de antes, no estima: un solo aviso dice por qué', async () => {
    const summary = await summaryOf(
      monthly(
        3,
        Array.from({ length: 7 }, () => 2_000_000),
      ),
      {
        now: OCTOBER,
        ...since('202603'),
      },
    );
    const about = summaryNotices(summary).filter((notice) => /12 meses|estima/i.test(notice));

    expect(jsonOf(summary).proyeccion).toEqual({
      categoria: null,
      mesDelTope: null,
      mesesPromediados: null,
      promedioMensual: null,
      resultado: 'recien-inscripto',
      total: null,
    });
    expect(about).toEqual([
      'Tu categoría rige desde 03/2026, dentro de este período. Si te inscribiste entonces, ARCA puede proyectar lo facturado a 12 meses. ARCLI no lo hace, y por eso tampoco estima cómo terminás el período.',
    ]);
  });

  it('quien se recategorizó y factura desde antes sigue con estimación, aunque lo anterior tenga más de 12 meses corridos', async () => {
    // El 23/12, lo del 10/12/2025 queda fuera de los últimos 12 meses. 11 × 2.000.000 + 2.000.000.
    const records = [
      voucherC(1, '2025-12-10', { puntoVenta: 5 }),
      ...monthly(
        1,
        Array.from({ length: 11 }, () => 2_000_000),
      ),
    ];

    expect(await projectionOf(records, { now: new Date('2026-12-23T15:00:00Z'), ...since('202608') })).toMatchObject({
      mesesPromediados: 6,
      resultado: 'no-se-pasa',
      total: 24_000_000,
    });
  });

  it('lo de más de un año antes del período no dice que venía facturando', async () => {
    const old = voucherC(1, '2024-05-10', { puntoVenta: 5 });
    const records = [old, ...monthly(8, [3_000_000, 3_000_000])];

    expect(await projectionOf(records, since('202608'))).toMatchObject({ resultado: 'recien-inscripto' });
    expect(await projectionOf(records)).toMatchObject({ mesesPromediados: 1, resultado: 'pocos-meses' });
  });
});

describe('sin tope no hay proyección', () => {
  it.each<[string, Changes]>([
    ['--anterior', { anterior: true, now: new Date('2027-01-15T15:00:00Z') }],
    ['incompleto', { confirmation: 'sin-preguntar' }],
    ['testing', { environment: 'testing' }],
    ['no monotributista', { status: async () => ({ condicion: 'responsable-inscripto', kind: 'no-monotributista' }) }],
    ['categoría desconocida', { status: async () => ({ kind: 'desconocida' }) }],
  ])('%s: ni el campo ni un aviso', async (_name, changes) => {
    const json = jsonOf(await summaryOf(nineOf(3_000_000), { now: OCTOBER, ...changes }));

    expect(json).not.toHaveProperty('proyeccion');
    expect(json.avisos.join(' ')).not.toMatch(/estima/i);
  });
});

it('el aviso dice que es una estimación, con qué datos, el total y la categoría', async () => {
  const notices = summaryNotices(await summaryOf(nineOf(3_000_000), { now: OCTOBER }));

  expect(notices).toContain(
    'Es una estimación: al ritmo de los últimos 6 meses completos ($ 3.000.000 por mes), cerrarías el 31/12/2026 con $ 36.000.000 y pasarías el tope en 11/2026. Por lo facturado, te correspondería la categoría E. No cuenta aumentos de precios ni cambios de los topes.',
  );
});

it.each([
  [
    30_000_000,
    'cerrarías el 31/12/2026 con $ 24.000.000 y no pasarías el tope de `monotributo.tope`. Por lo facturado, te correspondería la categoría C.',
  ],
  [23_000_000, 'y pasarías el tope de `monotributo.tope` en 12/2026.'],
])('con `monotributo.tope` en %i, dice que es ese', async (configuredLimit, text) => {
  const notices = summaryNotices(await summaryOf(nineOf(2_000_000), { configuredLimit, now: OCTOBER }));

  expect(notices.join(' ')).toContain(text);
});
