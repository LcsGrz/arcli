import { describe, expect, it, vi } from 'vitest';

import {
  CLIENT_CUIT_DASHED,
  companyClient,
  foreignClient,
} from '../../../modules/clients/__tests__/client-store.fixtures';
import { runCli } from '../../__tests__/config-keys.fixture';

import {
  comprobantes,
  EVERY_TYPE,
  EVERY_TYPE_TOTAL,
  inputError,
  keysOf,
  oneOfEachType,
  type PeriodVouchersJson,
  totalsOf,
  voucherFor,
} from './comprobantes.fixture';
import {
  arcaCalls,
  exportVoucher,
  facturasA,
  json,
  jsonError,
  neighbors,
  seed,
  seedClient,
  seedLastNumber,
  seen,
  useVatBookCommand,
  voucher,
} from './libro-iva.fixture';

/**
 * Tests de `arcli comprobantes`: qué comprobantes entran con cada filtro, cuánto suman y qué dice cuando en la base
 * faltan números. Contra SQLite de verdad y sin ARCA.
 */

vi.mock('../../../services/arca/arca-client.factory', async () => {
  const { arcaCalls: calls } = await import('./libro-iva.fixture');

  return {
    ArcaClientFactory: class {
      public create(): never {
        calls.count += 1;

        throw new Error('`arcli comprobantes` no va a ARCA.');
      }
    },
  };
});

useVatBookCommand();

const NOVEMBER = ['--periodo', '11/2026'] as const;

/** El `--json` de noviembre. */
const november = async (...args: readonly string[]) =>
  json<PeriodVouchersJson>(await comprobantes(...args, ...NOVEMBER, '--json'));

const LORO = { receptorNumeroDocumento: '30711111111', receptorTipoDocumento: 80 } as const;

describe('arcli comprobantes: los filtros', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('tipo, punto de venta y cliente se combinan entre sí y con el período', async () => {
    await seedClient(companyClient());
    await seed([
      voucherFor(6, 10_000, { ...LORO, numero: 1, puntoVenta: 5 }),
      // Cada uno de los demás no cumple uno solo de los filtros.
      voucherFor(1, 10_000, { ...LORO, numero: 1, puntoVenta: 5 }),
      voucherFor(6, 10_000, { ...LORO, numero: 1, puntoVenta: 3 }),
      voucherFor(6, 10_000, { numero: 2, puntoVenta: 5 }),
      voucherFor(6, 10_000, { ...LORO, fecha: '2026-12-02', numero: 3, puntoVenta: 5 }),
    ]);

    const result = await november('fb', '--pv', '5', '--cliente', 'loro');

    expect(keysOf(result)).toEqual(['6 5-1']);
    expect(result.totales).toEqual([{ cantidad: 1, moneda: 'PES', total: 100 }]);
    expect(result.filtros).toEqual({
      cliente: { alias: 'loro', numeroDocumento: 30711111111 },
      puntoVenta: 5,
      tipoArca: 6,
    });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('sin --punto-venta entran todos, aunque la config tenga uno: el total del período está entero', async () => {
    expect((await runCli('config', 'establecer', 'puntoVenta', '3')).code).toBe(0);
    await seed([
      voucherFor(6, 10_000, { numero: 1, puntoVenta: 3 }),
      voucherFor(6, 20_000, { numero: 1, puntoVenta: 5 }),
    ]);

    const result = await november();

    expect(keysOf(result)).toEqual(['6 3-1', '6 5-1']);
    expect(result.filtros.puntoVenta).toBeNull();
    expect(keysOf(await november('--punto-venta', '5'))).toEqual(['6 5-1']);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['fcea', 201],
    ['nceb', 208],
    ['rc', 15],
    ['nde', 20],
  ])('el atajo %s es solo ese tipo', async (shortcut, tipo) => {
    await seed(oneOfEachType());

    const result = await november(shortcut);

    expect(result.comprobantes.map(({ tipoArca }) => tipoArca)).toEqual([tipo]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('--cliente también encuentra por el documento, escrito con guiones', async () => {
    await seedClient(companyClient());
    await seed([voucherFor(1, 10_000, { ...LORO, numero: 1 }), voucherFor(1, 10_000, { numero: 2 })]);

    expect(keysOf(await november('--cliente', CLIENT_CUIT_DASHED))).toEqual(['1 3-1']);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('--cliente del exterior: las E que se le facturaron, que no tienen documento', async () => {
    const { id } = await seedClient(foreignClient());

    await seed([
      voucherFor(19, 10_000, { clienteId: id, numero: 1 }),
      voucherFor(19, 10_000, { numero: 2, receptorNombre: 'Otra Inc.' }),
    ]);

    expect(keysOf(await november('--cliente', 'acme-us'))).toEqual(['19 4-1']);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['un CUIT', '27-22222222-8', '27222222228', 80],
    ['un DNI', '12.345.678', '12345678', 96],
  ])('--cliente con %s que no está en la agenda filtra por ese documento', async (_name, ref, documento, tipo) => {
    await seed([
      voucherFor(6, 10_000, { numero: 1, receptorNumeroDocumento: documento, receptorTipoDocumento: tipo }),
      voucherFor(6, 10_000, { ...LORO, numero: 2 }),
    ]);

    const result = await november('--cliente', ref);

    expect(keysOf(result)).toEqual(['6 3-1']);
    expect(result.filtros.cliente).toEqual({ alias: null, numeroDocumento: Number(documento) });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['un alias', 'nadie'],
    ['un número que no es un documento', '123'],
  ])('%s que no está guardado es CLIENT_NOT_FOUND, como al facturar', async (_name, ref) => {
    const error = jsonError(await comprobantes('--cliente', ref, '--json'));

    expect(error.codigo).toBe('CLIENT_NOT_FOUND');
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('un tipo que no existe es un error de entrada que lo nombra', async () => {
    expect(await inputError('fz')).toContain('fz');
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('--testing y --produccion leen cada uno su base, sin ir a ARCA', async () => {
    await seed([voucherFor(1, 10_000, { numero: 5 })]);
    await seed([voucherFor(1, 10_000, { numero: 7 })], 'testing');

    const testing = await november('--testing');
    const production = await november('--produccion');

    expect([testing.entorno, keysOf(testing)]).toEqual(['testing', ['1 3-7']]);
    expect([production.entorno, keysOf(production)]).toEqual(['produccion', ['1 3-5']]);
    expect(arcaCalls.count).toBe(0);
  });
});

describe('arcli comprobantes: los totales', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('están todos los tipos; restan solo las notas de crédito, también las de FCE y E', async () => {
    await seed(oneOfEachType());

    const result = await november();

    expect(result.comprobantes.map(({ tipoArca }) => tipoArca).toSorted((left, right) => left - right)).toEqual(
      EVERY_TYPE.map(({ tipo }) => tipo),
    );
    expect(result.totales).toEqual([{ cantidad: EVERY_TYPE.length, moneda: 'PES', total: EVERY_TYPE_TOTAL }]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails(
    'cada moneda va aparte, con su cantidad y sus notas de crédito, sin convertir ni sumar entre sí',
    async () => {
      const dollars = { cotizacion: '1450.500000', moneda: 'DOL' } as const;

      await seed([
        voucherFor(1, 100_000, { numero: 1 }),
        voucherFor(1, 50_000, { ...dollars, numero: 2 }),
        voucherFor(3, 10_000, { ...dollars, numero: 1 }),
        voucherFor(19, 20_000, { ...dollars, numero: 1 }),
        voucherFor(19, 7000, { cotizacion: '1600.000000', moneda: '060', numero: 2 }),
      ]);

      const { totales } = await november();

      expect(totales.toSorted((left, right) => left.moneda.localeCompare(right.moneda))).toEqual([
        { cantidad: 1, moneda: '060', total: 70 },
        { cantidad: 3, moneda: 'DOL', total: 600 },
        { cantidad: 1, moneda: 'PES', total: 1000 },
      ]);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('los centavos cierran: 0,10 más 0,20 es 0,30', async () => {
    await seed([voucherFor(6, 10, { numero: 1 }), voucherFor(6, 20, { numero: 2 })]);

    expect(totalsOf(await november())).toEqual({ PES: 0.3 });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('un comprobante reemplazado no se cuenta', async () => {
    // El mismo número con otro CAE: el primero queda reemplazado.
    await seed([voucherFor(6, 99_900, { numero: 1 }), voucherFor(6, 10_000, { numero: 1 })]);

    const result = await november();

    expect(keysOf(result)).toEqual(['6 3-1']);
    expect(result.totales).toEqual([{ cantidad: 1, moneda: 'PES', total: 100 }]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('en texto: cuántos son, a quién y el total de cada moneda', async () => {
    await seed([
      voucher({ fecha: '2026-11-03', numero: 101, tipo: 1 }),
      voucherFor(3, 121_000, { numero: 15 }),
      exportVoucher({
        cotizacion: '1450.500000',
        fecha: '2026-11-21',
        moneda: 'DOL',
        numero: 31,
        totalCentavos: 250_000,
      }),
    ]);

    const result = await comprobantes(...NOVEMBER);
    const text = seen(result);

    expect(result.code, text).toBe(0);
    expect(text).toMatch(/\b3 comprobantes\b/);
    expect(text).toContain('ACME S.A.');
    expect(text).toMatch(/\$ 10\.890\b/);
    expect(text).toContain('2.500 USD');
  });
});

describe('arcli comprobantes: si faltan números', () => {
  const FA_101_A_103 = { desde: 101, hasta: 103, puntoVenta: 3, tipo: 1 } as const;

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno en el medio: lo dice con el comando que lo trae, y muestra igual los que hay', async () => {
    await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103)]);

    const result = await november();

    expect(keysOf(result)).toEqual(['1 3-101', '1 3-103']);
    expect(result.faltantes).toEqual([
      { comando: 'arcli consultar fa 102 --pv 3', desde: 102, hasta: 102, puntoVenta: 3, tipoArca: 1 },
    ]);

    const text = await comprobantes(...NOVEMBER);

    expect(text.code).toBe(0);
    expect(seen(text)).toContain('arcli consultar fa 102 --pv 3');
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('varios seguidos: un solo aviso, con el `arcli ultimos` que los trae juntos', async () => {
    await seed([...facturasA(101, 105), ...neighbors({ ...FA_101_A_103, hasta: 105 })]);
    await seedLastNumber({ numero: 106, puntoVenta: 3, tipo: 1 }, '2026-12-14T15:00:00.000Z');

    expect((await november()).faltantes).toEqual([
      { comando: 'arcli ultimos fa --pv 3 --cantidad 6', desde: 102, hasta: 104, puntoVenta: 3, tipoArca: 1 },
    ]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['fc', 11, 3],
    ['rc', 15, 3],
    ['ncec', 213, 3],
    ['fe', 19, 4],
  ])('también en los que el Libro IVA no mira o mira distinto: %s', async (shortcut, tipo, puntoVenta) => {
    await seed([
      voucherFor(tipo, 10_000, { numero: 5, puntoVenta }),
      voucherFor(tipo, 10_000, { numero: 7, puntoVenta }),
      ...neighbors({ desde: 5, hasta: 7, puntoVenta, tipo }),
    ]);

    expect((await november()).faltantes).toEqual([
      { comando: `arcli consultar ${shortcut} 6 --pv ${puntoVenta}`, desde: 6, hasta: 6, puntoVenta, tipoArca: tipo },
    ]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['anterior', 'el principio', /^arcli consultar fa 100 --pv 3$/],
    ['siguiente', 'el final', /^arcli ultimos fa --pv 3\b/],
  ] as const)('un período terminado sin el %s guardado: %s puede no estar entero', async (omit, _name, command) => {
    await seed([...facturasA(101, 102, 103), ...neighbors(FA_101_A_103, omit)]);

    expect((await november()).faltantes.map(({ comando }) => comando)).toEqual([expect.stringMatching(command)]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('el mes en curso no avisa por lo que todavía no se emitió', async () => {
    await seed([
      voucherFor(1, 10_000, { fecha: '2026-11-30', numero: 100 }),
      voucherFor(1, 10_000, { fecha: '2026-12-02', numero: 101 }),
      // Un tipo sin ninguno este mes.
      voucherFor(6, 10_000, { fecha: '2026-10-20', numero: 50 }),
    ]);

    expect(json<PeriodVouchersJson>(await comprobantes('--json')).faltantes).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('el mes en curso avisa si ARCA ya dijo un último número que no está guardado', async () => {
    await seed([
      voucherFor(1, 10_000, { fecha: '2026-11-30', numero: 100 }),
      voucherFor(1, 10_000, { fecha: '2026-12-02', numero: 101 }),
    ]);
    await seedLastNumber({ numero: 103, puntoVenta: 3, tipo: 1 }, '2026-12-14T15:00:00.000Z');

    expect(json<PeriodVouchersJson>(await comprobantes('--json')).faltantes.map(({ comando }) => comando)).toEqual([
      'arcli ultimos fa --pv 3 --cantidad 3',
    ]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con filtro de tipo o de punto de venta, avisa solo de lo que se pidió', async () => {
    await seed([
      ...facturasA(101, 103),
      ...neighbors(FA_101_A_103),
      voucherFor(6, 10_000, { numero: 5, puntoVenta: 5 }),
      voucherFor(6, 10_000, { numero: 7, puntoVenta: 5 }),
      ...neighbors({ desde: 5, hasta: 7, puntoVenta: 5, tipo: 6 }),
    ]);

    const commandsOf = async (...args: readonly string[]) =>
      (await november(...args)).faltantes.map(({ comando }) => comando);

    expect(await commandsOf('fa')).toEqual(['arcli consultar fa 102 --pv 3']);
    expect(await commandsOf('--pv', '5')).toEqual(['arcli consultar fb 6 --pv 5']);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con --cliente avisa igual, y no dice que los que faltan son de ese cliente', async () => {
    await seedClient(companyClient());
    // El 102 está guardado y es de otro: no falta, aunque el filtro no lo muestre.
    await seed([
      voucherFor(1, 10_000, { ...LORO, fecha: '2026-11-02', numero: 101 }),
      voucherFor(1, 10_000, { fecha: '2026-11-03', numero: 102 }),
      voucherFor(1, 10_000, { ...LORO, fecha: '2026-11-05', numero: 104 }),
      ...neighbors({ ...FA_101_A_103, hasta: 104 }),
    ]);

    const result = await november('--cliente', 'loro');

    expect(keysOf(result)).toEqual(['1 3-101', '1 3-104']);
    expect(result.faltantes.map(({ comando }) => comando)).toEqual(['arcli consultar fa 103 --pv 3']);

    const text = seen(await comprobantes(...NOVEMBER, '--cliente', 'loro'));

    expect(text).toContain('arcli consultar fa 103 --pv 3');
    // Desde "falta" hasta el comando, el aviso no nombra al cliente.
    expect(text).not.toMatch(/falta[^`]*(loro|Distribuidora Ñandú|Pájaro Azul)[^`]*`/i);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails(
    'el comando va al entorno que se miró: con --testing y la config en producción, lleva --testing',
    async () => {
      await seed([...facturasA(101, 103), ...neighbors(FA_101_A_103)], 'testing');

      expect((await november('--testing')).faltantes.map(({ comando }) => comando)).toEqual([
        'arcli consultar fa 102 --pv 3 --testing',
      ]);
    },
  );
});

describe('arcli comprobantes: sin nada guardado', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('en texto no es un error: explica que mira lo guardado y cómo traer lo que falte', async () => {
    const result = await comprobantes(...NOVEMBER);

    expect(result.code).toBe(0);
    expect(seen(result)).toMatch(/guardad/i);
    expect(seen(result)).toContain('arcli ultimos');
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('--json: las listas vacías', async () => {
    expect(await november()).toMatchObject({ comprobantes: [], faltantes: [], totales: [] });
  });
});
