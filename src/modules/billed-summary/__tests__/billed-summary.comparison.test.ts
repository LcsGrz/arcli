import { describe, expect, it } from 'vitest';

import type { VoucherRecord } from '../../vouchers/voucher-record-store';

import { arcaWith, jsonOf, limitOf, summaryOf, voucherC, voucherE } from './billed-summary.fixtures';

/**
 * "Cómo viene tu negocio" en `arcli resumen`, el 23/12/2026: contra las mismas fechas de un año antes, el mejor cliente y
 * los nuevos. Todo se mira en el `--json`, que es contrato.
 */

type Records = Parameters<typeof summaryOf>[0];
type Changes = Parameters<typeof summaryOf>[1];

const json = async (records: Records, changes?: Changes) => jsonOf(await summaryOf(records, changes));

const receiver = (receptorNumeroDocumento: string, receptorNombre: string, receptorTipoDocumento = 80) => ({
  receptorNombre,
  receptorNumeroDocumento,
  receptorTipoDocumento,
});

const ACME = receiver('30711111111', 'ACME S.A.');
const GLOBEX = receiver('30722222222', 'Globex SRL');
const CONSUMER: Partial<VoucherRecord> = {
  receptorNombre: undefined,
  receptorNumeroDocumento: '0',
  receptorTipoDocumento: 99,
};
const FOREIGN = {
  receptorCuitPais: undefined,
  receptorDomicilio: undefined,
  receptorIdImpositivo: undefined,
};

const c = (numero: number, fecha: string, pesos: number, overrides: Partial<VoucherRecord> = {}) =>
  voucherC(numero, fecha, { totalCentavos: pesos * 100, ...overrides });

/** Una E en pesos del archivo de Mis Comprobantes: con el nombre, sin el país. */
const importedE = (numero: number, fecha: string) =>
  voucherE(numero, fecha, {
    ...FOREIGN,
    cotizacion: '1.000000',
    fuente: 'importado',
    moneda: 'PES',
    receptorNombre: 'Initech LLC',
    receptorPais: undefined,
  });

const YEAR_BEFORE = { desde: '2025-01-01', hasta: '2025-12-23' };

/** $ 200.000 en el tramo anterior y $ 300.000 en el período, sin que falte ninguno. */
const TWO_YEARS = [
  c(1, '2024-06-10', 999_000, GLOBEX),
  c(2, '2025-01-01', 120_000, ACME),
  c(3, '2025-12-23', 80_000, ACME),
  c(4, '2025-12-24', 777_000, ACME),
  c(5, '2026-01-01', 150_000, ACME),
  c(6, '2026-12-23', 150_000, ACME),
];

describe('contra las mismas fechas de un año antes', () => {
  it('los dos totales, la diferencia y el porcentaje: hoy hace un año entra y el día siguiente no', async () => {
    expect(await json(TWO_YEARS)).toMatchObject({
      comparacion: {
        diferencia: 100_000,
        faltantes: [],
        motivo: null,
        periodo: YEAR_BEFORE,
        porcentaje: 50,
        total: 200_000,
      },
      total: 300_000,
    });
  });

  it('si facturaste menos, negativos', async () => {
    const { comparacion } = await json([c(1, '2025-05-01', 300_000), c(2, '2026-05-01', 200_000)]);

    expect(comparacion).toMatchObject({ diferencia: -100_000, porcentaje: -33.33 });
  });

  it('con `--anterior`, los 12 meses enteros contra los 12 de antes', async () => {
    // El período anterior del 23/12/2026 va del 1/7/2025 al 30/6/2026.
    const { comparacion } = await json(
      [c(1, '2024-06-30', 1), c(2, '2024-07-01', 40), c(3, '2025-06-30', 60), c(4, '2025-07-01', 150)],
      { anterior: true },
    );

    expect(comparacion).toMatchObject({
      diferencia: 50,
      periodo: { desde: '2024-07-01', hasta: '2025-06-30' },
      total: 100,
    });
  });

  it('un 29/2 se compara hasta el 28/2', async () => {
    const { comparacion } = await json([c(1, '2027-02-28', 100), c(2, '2028-02-29', 100)], {
      now: new Date('2028-02-29T15:00:00Z'),
    });

    expect(comparacion).toMatchObject({
      diferencia: 0,
      periodo: { desde: '2026-07-01', hasta: '2027-02-28' },
    });
  });

  it('uno con fecha posterior a hoy no cuenta', async () => {
    const { comparacion } = await json([...TWO_YEARS, c(7, '2026-12-28', 900_000)]);

    expect(comparacion).toMatchObject({ diferencia: 100_000 });
  });

  it('en los dos tramos las notas de crédito restan y la E va en pesos', async () => {
    const { comparacion, total } = await json([
      c(1, '2025-03-01', 500_000),
      c(1, '2025-03-02', 100_000, { tipo: 13 }),
      voucherE(1, '2025-04-01', { cotizacion: '1000.000000', totalCentavos: 10_000 }),
      c(2, '2026-03-01', 500_000),
      c(2, '2026-03-02', 200_000, { tipo: 13 }),
      voucherE(2, '2026-04-01', { cotizacion: '1500.000000', totalCentavos: 20_000 }),
    ]);

    expect(total).toBe(600_000);
    expect(comparacion).toMatchObject({ diferencia: 100_000, porcentaje: 20, total: 500_000 });
  });

  it.each([
    ['0', 100_000, 0],
    ['negativo', 150_000, -50_000],
  ])('con el total de antes en %s, la diferencia va sin porcentaje', async (_name, credit, total) => {
    const { comparacion } = await json([
      c(1, '2025-03-01', 100_000),
      c(1, '2025-03-02', credit, { tipo: 13 }),
      c(2, '2026-03-01', 100_000),
    ]);

    expect(comparacion).toMatchObject({
      diferencia: 100_000 - total,
      motivo: null,
      porcentaje: null,
      total,
    });
  });

  it('quien no es monotributista también compara', async () => {
    const { comparacion, sinTope } = await json(TWO_YEARS, {
      status: async () => ({ condicion: 'responsable-inscripto', kind: 'no-monotributista' }),
    });

    expect(sinTope).toBe('no-monotributista');
    expect(comparacion).toMatchObject({ diferencia: 100_000 });
  });
});

describe('no compara, dice por qué y el tope sigue igual', () => {
  const NOTHING = { clientesNuevos: null, diferencia: null, porcentaje: null, total: null };

  it.each<[string, Records, string, readonly object[]]>([
    [
      'un hueco en el tramo anterior',
      [c(1, '2025-02-01', 100), c(3, '2025-03-01', 100), c(4, '2026-02-01', 100)],
      'anterior-incompleto',
      [{ comando: 'arcli consultar fc 2 --pv 3', desde: 2, hasta: 2, motivo: 'numeracion' }],
    ],
    [
      'una E sin cotización en el tramo anterior',
      [voucherE(1, '2025-02-01', { cotizacion: undefined }), voucherE(2, '2026-02-01')],
      'anterior-incompleto',
      [{ comando: 'arcli consultar fe 1 --pv 4 --arca', motivo: 'sin-cotizacion' }],
    ],
    [
      'nada guardado de esas fechas, y faltan',
      [c(9, '2025-12-30', 100), c(10, '2026-02-01', 100)],
      'anterior-sin-comprobantes',
      [{ comando: 'arcli consultar fc 8 --pv 3', desde: 8, hasta: 8, motivo: 'numeracion' }],
    ],
    [
      'nada guardado de esas fechas, aunque la numeración empiece en 1',
      [c(1, '2026-02-01', 100)],
      'anterior-sin-comprobantes',
      [],
    ],
  ])('%s', async (_name, records, motivo, faltantes) => {
    const result = await json(records);

    expect(result.comparacion).toMatchObject({
      ...NOTHING,
      faltantes,
      motivo,
      periodo: YEAR_BEFORE,
    });
    expect(result.comparacion.aviso).toContain('No se compara con un año antes');
    expect(result).toMatchObject({
      completo: true,
      faltantes: [],
      sinTope: null,
      tope: limitOf('D') / 100,
    });
    expect(result.avisos.join(' ')).not.toContain('No se compara');
  });

  it.each<[string, Changes]>([
    ['falta uno del período', { arca: arcaWith([{ numero: 7, puntoVenta: 3, tipo: 11 }]) }],
    ['sin confirmar lo de afuera', { confirmation: 'sin-preguntar' }],
    ['en testing', { environment: 'testing' }],
  ])('%s: tampoco hay mejor cliente', async (_name, changes) => {
    expect(await json(TWO_YEARS, changes)).toMatchObject({
      comparacion: { ...NOTHING, faltantes: [], motivo: 'incompleto' },
      completo: false,
      mejorCliente: null,
    });
  });

  it('los comandos llevan el entorno cuando no es el de la config', async () => {
    const { comparacion } = await json([c(1, '2025-02-01', 100), c(3, '2025-03-01', 100)], {
      commandEnvironment: 'produccion',
    });

    expect(comparacion.faltantes).toMatchObject([{ comando: 'arcli consultar fc 2 --pv 3 --produccion' }]);
  });

  it('a ARCA le pide lo mismo que sin la comparación, y una sola vez', async () => {
    const asked: string[] = [];
    const arca = arcaWith(TWO_YEARS);

    await summaryOf(TWO_YEARS, {
      arca: {
        exportPointsOfSale: () => {
          asked.push('puntos de exportación');

          return arca.exportPointsOfSale();
        },
        lastNumber: (series) => {
          asked.push(`${series.puntoVenta}-${series.tipo}`);

          return arca.lastNumber(series);
        },
        pointsOfSale: () => {
          asked.push('puntos de venta');

          return arca.pointsOfSale();
        },
      },
    });

    expect(asked.toSorted()).toEqual(
      [
        'puntos de venta',
        'puntos de exportación',
        // Los C y su FCE en el punto de venta 3, y los E en el 4.
        ...[11, 12, 13, 15, 211, 212, 213].map((tipo) => `3-${tipo}`),
        ...[19, 20, 21].map((tipo) => `4-${tipo}`),
      ].toSorted(),
    );
  });

  it.fails('con una serie de la web en el tramo de antes compara, y el aviso nombra la web de ARCA', async () => {
    // ARCA no la conoce y no hay ninguna posterior: que sea la última no se puede saber.
    const web = [c(1, '2025-03-01', 30_000), c(2, '2025-05-01', 20_000)].map((record) => ({
      ...record,
      fuente: 'importado',
      puntoVenta: 2,
    }));
    const { comparacion, completo } = await json([...TWO_YEARS, ...web], { arca: arcaWith(TWO_YEARS) });

    expect(completo).toBe(true);
    expect(comparacion).toMatchObject({ diferencia: 50_000, faltantes: [], motivo: null, total: 250_000 });
    expect(comparacion.aviso).toContain('si facturaste en la web de ARCA u otro sistema y no lo importaste');
  });
});

describe('el mejor cliente', () => {
  it('por documento y no por nombre, con las notas restando, y qué parte del total es', async () => {
    const { mejorCliente } = await json([
      c(1, '2026-02-01', 500_000, GLOBEX),
      c(1, '2026-02-02', 300_000, { ...GLOBEX, tipo: 13 }),
      c(2, '2026-03-01', 150_000, ACME),
      c(3, '2026-04-01', 150_000, { ...ACME, receptorNombre: 'Acme Sociedad Anónima' }),
      c(4, '2026-05-01', 100_000, CONSUMER),
    ]);

    expect(mejorCliente).toEqual({
      nombre: 'Acme Sociedad Anónima',
      numeroDocumento: 30711111111,
      porcentaje: 50,
      tipoDocumento: 80,
      total: 300_000,
    });
  });

  it('el consumidor final sin identificar cuenta en el total, pero no compite', async () => {
    const { mejorCliente } = await json([c(1, '2026-02-01', 900_000, CONSUMER), c(2, '2026-03-01', 100_000, ACME)]);

    expect(mejorCliente).toMatchObject({ nombre: 'ACME S.A.', porcentaje: 10 });
  });

  it('uno del exterior no tiene documento y compite igual, separado de otro del mismo país', async () => {
    const { mejorCliente } = await json([
      c(1, '2026-02-01', 1_000_000, ACME),
      voucherE(1, '2026-03-01', {
        ...FOREIGN,
        cotizacion: '1000.000000',
        receptorNombre: 'Initech LLC',
      }),
      voucherE(2, '2026-03-02', {
        ...FOREIGN,
        cotizacion: '1000.000000',
        receptorNombre: 'INITECH LLC',
      }),
      voucherE(3, '2026-03-03', {
        ...FOREIGN,
        cotizacion: '1000.000000',
        receptorNombre: 'Umbrella Inc',
      }),
    ]);

    expect(mejorCliente).toMatchObject({
      nombre: 'INITECH LLC',
      porcentaje: 50,
      tipoDocumento: null,
      total: 2_000_000,
    });
  });

  it.fails('con una E importada, que no dice de qué país es, no se sabe cuál es', async () => {
    const { completo, mejorCliente } = await json([importedE(1, '2026-03-01'), c(1, '2026-02-01', 250_000, ACME)]);

    expect(completo).toBe(true);
    expect(mejorCliente).toBeNull();
  });

  it('si solo es más que el total por las notas de otro, va sin porcentaje', async () => {
    // GLOBEX queda en contra: ACME sería el 125 % del total.
    const { mejorCliente } = await json([
      c(1, '2026-02-01', 100_000, ACME),
      c(1, '2026-02-02', 20_000, { ...GLOBEX, tipo: 13 }),
    ]);

    expect(mejorCliente).toMatchObject({ nombre: 'ACME S.A.', porcentaje: null, total: 100_000 });
  });

  it.each<[string, Records]>([
    ['sin clientes identificados', [c(1, '2026-02-01', 100, CONSUMER)]],
    ['con el total en 0', [c(1, '2026-02-01', 100, ACME), c(1, '2026-02-02', 100, { ...GLOBEX, tipo: 13 })]],
    [
      'con el único cliente en contra',
      [c(1, '2026-02-01', 100, CONSUMER), c(1, '2026-02-02', 50, { ...ACME, tipo: 13 })],
    ],
  ])('%s, no hay', async (_name, records) => {
    expect((await json(records)).mejorCliente).toBeNull();
  });
});

describe('los clientes nuevos', () => {
  it('los del período sin ninguno guardado de antes, tampoco del tramo que no se compara', async () => {
    const { comparacion } = await json([
      c(1, '2023-03-01', 100, GLOBEX),
      c(2, '2025-03-01', 100, CONSUMER),
      c(3, '2025-12-30', 100, receiver('27222222222', 'Ana')),
      c(4, '2026-02-01', 100, GLOBEX),
      c(5, '2026-02-02', 100, receiver('27222222222', 'Ana')),
      c(6, '2026-02-03', 100, CONSUMER),
      c(7, '2026-02-04', 100, ACME),
      c(8, '2026-02-05', 100, { ...ACME, receptorNombre: 'Otro nombre' }),
      // El mismo número en otro tipo de documento es otra persona.
      c(9, '2026-02-06', 100, receiver('12345678', 'Un DNI', 96)),
      c(10, '2026-02-07', 100, receiver('12345678', 'Un pasaporte', 94)),
    ]);

    expect(comparacion).toMatchObject({ clientesNuevos: 3 });
  });

  it.fails('del exterior: uno que coincide con dos distintos no los junta', async () => {
    const globex = (numero: number, fecha: string, receptorIdImpositivo: string | undefined) =>
      voucherE(numero, fecha, {
        ...FOREIGN,
        cotizacion: '1000.000000',
        receptorIdImpositivo,
        receptorNombre: 'Globex',
      });
    const { comparacion, mejorCliente } = await json([
      c(1, '2025-03-01', 100),
      globex(1, '2026-03-01', '11-1'),
      globex(2, '2026-03-02', '22-2'),
      globex(3, '2026-03-03', undefined),
    ]);

    expect(comparacion).toMatchObject({ clientesNuevos: 2 });
    expect(mejorCliente).toMatchObject({ total: 2_000_000 });
  });

  it.fails.each<[string, Records]>([
    [
      'una E importada de antes y una emitida con ARCLI a la misma empresa',
      [importedE(1, '2025-03-01'), voucherE(2, '2026-03-01', { ...FOREIGN, receptorNombre: 'Initech LLC' })],
    ],
    ['una E importada en el período', [c(1, '2025-03-01', 100), importedE(1, '2026-03-01')]],
  ])('%s: compara, pero no se sabe cuántos son, y lo dice', async (_name, records) => {
    const { comparacion } = await json(records);

    expect(comparacion).toMatchObject({ clientesNuevos: null, motivo: null });
    expect(comparacion.diferencia).not.toBeNull();
    expect(comparacion.aviso).toContain('No se sabe cuántos clientes son nuevos');
  });

  it('una E importada de antes no molesta si en el período no hay ninguna E', async () => {
    const { comparacion } = await json([importedE(1, '2025-03-01'), c(1, '2026-03-01', 100, ACME)]);

    expect(comparacion).toMatchObject({ clientesNuevos: 1 });
  });
});
