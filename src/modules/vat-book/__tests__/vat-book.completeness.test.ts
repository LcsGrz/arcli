import { describe, expect, it } from 'vitest';

import { first } from '../../../testing/indices';
import type { LastNumber, PeriodBoundary, VoucherPeriod } from '../../vouchers/voucher-record-store';
import type { PeriodVoucher } from '../../vouchers/voucher-series';
import {
  checkVatBookCompleteness,
  exportLookups,
  type VatBookCompleteness,
  type VatBookCompletenessInput,
} from '../vat-book.completeness';

/*
 * Qué falta para que noviembre esté entero (la parte pura): huecos, bordes del mes sin confirmar y
 * comprobantes sin el detalle. Que los reemplazados no cuenten lo hace la lectura (`readPeriod`) y el nombre que
 * falta, `vatBookRecord` (`sin-nombre`); acá entran los vigentes. Los comandos se comparan por el comienzo: después
 * puede ir el entorno (`--testing`).
 */

const NOVEMBER = { desde: '2026-11-01', hasta: '2026-11-30' } as const;

/** Facturas A del punto de venta 3, guardadas con el detalle completo, una por día desde el 2. */
const facturasA = (...numeros: number[]): PeriodVoucher[] =>
  numeros.map((numero, index) => ({
    detalleCompleto: true,
    fecha: `2026-11-${String(index + 2).padStart(2, '0')}`,
    numero,
    puntoVenta: 3,
    tipo: 1,
  }));

/** El anterior y el siguiente de las facturas A del punto de venta 3, guardados fuera del mes. */
const bordesA = (anterior?: number, siguiente?: number): PeriodBoundary => ({
  ...(anterior === undefined ? {} : { previous: { fecha: '2026-10-31', fuente: 'arca', numero: anterior } }),
  puntoVenta: 3,
  ...(siguiente === undefined ? {} : { next: { fecha: '2026-12-01', fuente: 'arca', numero: siguiente } }),
  tipo: 1,
});

const ultimoA = (numero: number, consultadoEl: string): LastNumber => ({
  consultadoEl,
  numero,
  puntoVenta: 3,
  tipo: 1,
});

async function check(input: Partial<VatBookCompletenessInput>): Promise<VatBookCompleteness> {
  return checkVatBookCompleteness({
    boundaries: [],
    environment: 'produccion',
    lastNumbers: [],
    periodo: NOVEMBER,
    records: [],
    ...input,
  });
}

/** El resultado incompleto, o falla diciendo que dio completo. */
async function missing(input: Partial<VatBookCompletenessInput>) {
  const result = await check(input);

  if (result.completo) {
    throw new Error('Dio completo y no lo está.');
  }

  return result;
}

describe('checkVatBookCompleteness: la entrada', () => {
  it('recibe lo que devuelve readPeriod, con el mes', () => {
    const period: VoucherPeriod = { boundaries: [bordesA(100, 103)], lastNumbers: [], records: [] };
    const input: VatBookCompletenessInput = { ...period, environment: 'produccion', periodo: NOVEMBER };

    expect(checkVatBookCompleteness(input).revisado).toEqual([{ puntoVenta: 3, tipo: 1 }]);
  });
});

describe('checkVatBookCompleteness: el mes entero', () => {
  it('con el anterior y el siguiente guardados fuera del mes y sin huecos, está completo', async () => {
    expect(await check({ boundaries: [bordesA(100, 105)], records: facturasA(101, 102, 103, 104) })).toEqual({
      completo: true,
      revisado: [{ puntoVenta: 3, tipo: 1 }],
    });
  });

  it('si el primero del mes es el 1, no necesita el anterior', async () => {
    const result = await check({ boundaries: [bordesA(undefined, 3)], records: facturasA(1, 2) });

    expect(result).toEqual({ completo: true, revisado: [{ puntoVenta: 3, tipo: 1 }] });
  });

  it('cada tipo y punto de venta tiene su numeración: no se mezclan', async () => {
    const otherPointOfSale = facturasA(3, 4).map((voucher) => ({ ...voucher, puntoVenta: 4 }));
    const result = await check({
      boundaries: [bordesA(undefined, 3), { ...bordesA(2, 5), puntoVenta: 4 }],
      records: [...facturasA(1, 2), ...otherPointOfSale],
    });

    expect(result).toEqual({
      completo: true,
      revisado: [
        { puntoVenta: 3, tipo: 1 },
        { puntoVenta: 4, tipo: 1 },
      ],
    });
  });
});

describe('checkVatBookCompleteness: huecos', () => {
  it('un número que falta en el medio, con el comando que lo trae de ARCA', async () => {
    const result = await missing({ boundaries: [bordesA(100, 105)], records: facturasA(101, 102, 104) });

    expect(result.huecos).toEqual([
      {
        comando: expect.stringMatching(/^arcli consultar fa 103 --pv 3\b/),
        desde: 103,
        hasta: 103,
        puntoVenta: 3,
        tipo: 1,
      },
    ]);
    expect(result.bordes).toEqual([]);
    expect(result.sinDetalle).toEqual([]);
  });

  it('los números seguidos que faltan van en un rango con un solo comando; dos huecos son dos', async () => {
    const result = await missing({
      boundaries: [bordesA(100, 111)],
      environment: 'testing',
      records: facturasA(101, 105, 108, 110),
    });

    expect(result.huecos.map(({ desde, hasta }) => [desde, hasta])).toEqual([
      [102, 104],
      [106, 107],
      [109, 109],
    ]);
    expect(first(result.huecos).comando).toMatch(/^arcli \S+ fa\b.*--pv 3\b/);
  });

  it('un último de ARCA viejo, anterior al hueco, no sirve: consultar de a uno, no ultimos --cantidad 0', async () => {
    const result = await missing({
      environment: 'testing',
      boundaries: [bordesA(100, 111)],
      lastNumbers: [ultimoA(104, '2026-11-10T12:00:00.000Z')],
      records: facturasA(101, 105, 110),
    });

    expect(result.huecos.map(({ comando, desde }) => [desde, comando])).toContainEqual([
      106,
      'arcli consultar fa <número> --pv 3',
    ]);
  });

  it('un rango usa ultimos si ARCA dijo un último que lo alcanza; si no, consultar de a uno', async () => {
    const withLast = (numero: number) =>
      missing({
        boundaries: [bordesA(100, 111)],
        environment: 'testing',
        records: facturasA(101, 105, 110),
        lastNumbers: [ultimoA(numero, '2026-12-20T12:00:00.000Z')],
      });

    // Del 102 al 120 (el último que dijo ARCA) son 19, y uno más por si se emitió otro después.
    expect(first((await withLast(120)).huecos).comando).toBe('arcli ultimos fa --pv 3 --cantidad 20');
    expect(first((await withLast(200)).huecos).comando).toBe('arcli consultar fa <número> --pv 3');
  });

  it('en producción, si ultimos no los alcanza, se importan', async () => {
    const commandWith = async (numero: number) =>
      first(
        (
          await missing({
            boundaries: [bordesA(100, 111)],
            lastNumbers: [ultimoA(numero, '2026-12-20T12:00:00.000Z')],
            records: facturasA(101, 110),
          })
        ).huecos,
      ).comando;

    expect(await commandWith(150)).toBe('arcli ultimos fa --pv 3 --cantidad 50');
    expect(await commandWith(151)).toBe('arcli comprobantes importar emitidos.csv');
  });

  it('sin bordes de fin ni de mes no dice desde cuándo correr ultimos', async () => {
    const result = await missing({ boundaries: [bordesA(undefined, 105)], records: facturasA(101, 102, 103, 104) });

    expect(result.ultimosDespuesDel).toBeUndefined();
  });

  it('en una E el comando usa el atajo fe', async () => {
    const result = await missing({
      boundaries: [
        {
          previous: { fecha: '2026-10-20', fuente: 'arca', numero: 30 },
          puntoVenta: 4,
          next: { fecha: '2026-12-02', fuente: 'arca', numero: 34 },
          tipo: 19,
        },
      ],
      records: [
        { detalleCompleto: true, fecha: '2026-11-03', numero: 31, puntoVenta: 4, tipo: 19 },
        { detalleCompleto: true, fecha: '2026-11-21', numero: 33, puntoVenta: 4, tipo: 19 },
      ],
    });

    expect(first(result.huecos).comando).toMatch(/^arcli consultar fe 32 --pv 4\b/);
  });
});

describe('checkVatBookCompleteness: los bordes del mes', () => {
  it('falta el anterior al primero: puede haber del mes antes', async () => {
    const result = await missing({ boundaries: [bordesA(undefined, 105)], records: facturasA(101, 102, 103, 104) });

    expect(result.bordes).toEqual([
      { comando: expect.stringMatching(/^arcli consultar fa 100 --pv 3\b/), lado: 'inicio', puntoVenta: 3, tipo: 1 },
    ]);
    expect(result.huecos).toEqual([]);
  });

  it('el anterior guardado no es el inmediato (98 antes del 101): tampoco alcanza', async () => {
    const result = await missing({ boundaries: [bordesA(98, 105)], records: facturasA(101, 102, 103, 104) });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['inicio']);
  });

  it('falta el siguiente al último y no hay últimos números: puede haber del mes después', async () => {
    const result = await missing({ boundaries: [bordesA(100)], records: facturasA(101, 102, 103, 104) });

    expect(result.bordes).toEqual([
      { comando: expect.stringMatching(/^arcli ultimos fa --pv 3\b/), lado: 'fin', puntoVenta: 3, tipo: 1 },
    ]);
  });

  it('sin el siguiente alcanza con que ARCA haya dicho, pasada la ventana de fechas, que el último era ese', async () => {
    // ARCA acepta fechas de hasta 10 días antes de la emisión: el 11/12 ya no se puede emitir con fecha de noviembre.
    const result = await check({
      boundaries: [bordesA(100)],
      records: facturasA(101, 102, 103, 104),
      lastNumbers: [ultimoA(104, '2026-12-11T15:00:00.000Z')],
    });

    expect(result).toEqual({ completo: true, revisado: [{ puntoVenta: 3, tipo: 1 }] });
  });

  it('si ARCA lo dijo antes del fin del mes no alcanza: después pudo haber otros', async () => {
    const result = await missing({
      boundaries: [bordesA(100)],
      records: facturasA(101, 102, 103, 104),
      lastNumbers: [ultimoA(104, '2026-11-29T15:00:00.000Z')],
    });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['fin']);
  });

  it('un último consultado dentro de la ventana de fechas no alcanza: todavía se pudo emitir con fecha del mes', async () => {
    // El 1/12 ARCA dice 104; el 5/12 se puede emitir la 105 con fecha 30/11 (servicios: hasta 10 días antes).
    const result = await missing({
      boundaries: [bordesA(100)],
      records: facturasA(101, 102, 103, 104),
      lastNumbers: [ultimoA(104, '2026-12-01T15:00:00.000Z')],
    });

    expect(result.bordes).toEqual([
      { comando: expect.stringMatching(/^arcli ultimos fa --pv 3\b/), lado: 'fin', puntoVenta: 3, tipo: 1 },
    ]);
    expect(result.ultimosDespuesDel).toBe('2026-12-10');
  });

  it('la ventana termina el 10/12 de la Argentina: 02:30 UTC del 11 todavía es el 10', async () => {
    const at = (consultadoEl: string) =>
      check({
        boundaries: [bordesA(100)],
        records: facturasA(101, 102),
        lastNumbers: [ultimoA(102, consultadoEl)],
      });

    // Al terminar el mes todavía se puede emitir con fecha del 30/11 (antes de este arreglo, esto daba completo).
    expect((await at('2026-12-01T03:30:00.000Z')).completo).toBe(false);
    // 23:30 del 10/12 en la Argentina (UTC−3): todavía se puede. 00:30 del 11/12: ya no.
    expect((await at('2026-12-11T02:30:00.000Z')).completo).toBe(false);
    expect((await at('2026-12-11T03:30:00.000Z')).completo).toBe(true);
  });

  it('si ARCA dijo un último mayor, faltan los del medio aunque lo haya dicho después del mes', async () => {
    const result = await missing({
      boundaries: [bordesA(100)],
      records: facturasA(101, 102, 103, 104),
      lastNumbers: [ultimoA(106, '2026-12-15T15:00:00.000Z')],
    });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['fin']);
  });

  it('con los dos bordes sin confirmar dice desde cuándo correr ultimos', async () => {
    const result = await missing({ boundaries: [bordesA(98)], records: facturasA(101, 102, 103, 104) });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['inicio', 'fin']);
    expect(result.ultimosDespuesDel).toBe('2026-12-10');
  });

  it('el último de ARCA de otro tipo no confirma el fin', async () => {
    const result = await missing({
      boundaries: [bordesA(100)],
      lastNumbers: [{ consultadoEl: '2026-12-15T12:00:00.000Z', numero: 104, puntoVenta: 3, tipo: 6 }],
      records: facturasA(101, 102, 103, 104),
    });

    expect(result.bordes.filter(({ tipo }) => tipo === 1).map(({ lado }) => lado)).toEqual(['fin']);
  });
});

describe('checkVatBookCompleteness: tipos y puntos de venta sin comprobantes en el mes', () => {
  /** Notas de crédito B del punto de venta 3: la última guardada es de octubre. */
  const notasB = (siguiente?: number): PeriodBoundary => ({
    previous: { fecha: '2026-10-15', fuente: 'arca', numero: 40 },
    puntoVenta: 3,
    ...(siguiente === undefined ? {} : { next: { fecha: '2026-12-03', fuente: 'arca', numero: siguiente } }),
    tipo: 8,
  });

  it('conocido por la base y sin nada que confirme que no hubo: no sé si emitiste en noviembre', async () => {
    const result = await missing({ boundaries: [notasB()] });

    expect(result.bordes).toEqual([
      { comando: expect.stringMatching(/^arcli ultimos ncb --pv 3\b/), lado: 'mes', puntoVenta: 3, tipo: 8 },
    ]);
  });

  it('el siguiente al último de octubre es de diciembre: no hubo en noviembre', async () => {
    expect(await check({ boundaries: [notasB(41)] })).toEqual({
      completo: true,
      revisado: [{ puntoVenta: 3, tipo: 8 }],
    });
  });

  it('ARCA dijo, pasada la ventana de fechas, que el último sigue siendo el de octubre: no hubo en noviembre', async () => {
    const result = await check({
      boundaries: [notasB()],
      lastNumbers: [{ consultadoEl: '2026-12-15T12:00:00.000Z', numero: 40, puntoVenta: 3, tipo: 8 }],
    });

    expect(result).toEqual({ completo: true, revisado: [{ puntoVenta: 3, tipo: 8 }] });
  });

  it('si ARCA lo dijo dentro de la ventana de fechas, todavía no se sabe', async () => {
    const result = await missing({
      boundaries: [notasB()],
      lastNumbers: [{ consultadoEl: '2026-12-05T12:00:00.000Z', numero: 40, puntoVenta: 3, tipo: 8 }],
    });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['mes']);
    expect(result.ultimosDespuesDel).toBe('2026-12-10');
  });
});

describe('checkVatBookCompleteness: series de WSFEv1 sin nada en el mes', () => {
  it('la serie arranca en diciembre (la 1 es la siguiente al mes): no hubo en noviembre', async () => {
    const result = await check({
      boundaries: [{ next: { fecha: '2026-12-03', fuente: 'arca', numero: 1 }, puntoVenta: 3, tipo: 1 }],
    });

    expect(result).toEqual({ completo: true, revisado: [{ puntoVenta: 3, tipo: 1 }] });
  });

  it('solo la conoce ultimos, que dijo 0 pasada la ventana de fechas: no hubo en noviembre', async () => {
    const result = await check({ lastNumbers: [ultimoA(0, '2026-12-15T12:00:00.000Z')] });

    expect(result).toEqual({ completo: true, revisado: [{ puntoVenta: 3, tipo: 1 }] });
  });
});

describe('checkVatBookCompleteness: el orden de las listas', () => {
  it('por punto de venta, tipo y número, aunque la base los dé por tipo primero', async () => {
    const sinDetalle = (numero: number, puntoVenta: number, tipo: number): PeriodVoucher => ({
      fecha: '2026-11-10',
      numero,
      puntoVenta,
      tipo,
    });
    const result = await missing({
      records: [sinDetalle(20, 3, 6), sinDetalle(10, 5, 1), sinDetalle(18, 3, 6), sinDetalle(7, 3, 1)],
    });

    expect(result.sinDetalle.map(({ numero, puntoVenta, tipo }) => [puntoVenta, tipo, numero])).toEqual([
      [3, 1, 7],
      [3, 6, 18],
      [3, 6, 20],
      [5, 1, 10],
    ]);
    expect(result.revisado).toEqual([
      { puntoVenta: 3, tipo: 1 },
      { puntoVenta: 3, tipo: 6 },
      { puntoVenta: 5, tipo: 1 },
    ]);
  });
});

describe('checkVatBookCompleteness: sin el detalle', () => {
  it('los que no tienen el detalle completo, o no se sabe, con el comando que lo trae de ARCA', async () => {
    // 102 dice que no está completo; 103 no lo dice ("no se sabe", como lo guardado antes del detalle).
    const comprobantes = facturasA(101, 102, 103).map(({ detalleCompleto, ...voucher }) => {
      if (voucher.numero === 103) return voucher;

      return { ...voucher, detalleCompleto: voucher.numero === 101 && detalleCompleto === true };
    });
    const result = await missing({ boundaries: [bordesA(100, 104)], records: comprobantes });

    expect(result.sinDetalle).toEqual([
      {
        comando: expect.stringMatching(/^arcli consultar fa 102 --pv 3 --arca\b/),
        numero: 102,
        puntoVenta: 3,
        tipo: 1,
      },
      {
        comando: expect.stringMatching(/^arcli consultar fa 103 --pv 3 --arca\b/),
        numero: 103,
        puntoVenta: 3,
        tipo: 1,
      },
    ]);
  });
});

describe('checkVatBookCompleteness: todo junto', () => {
  it('dice todos los problemas de una vez, no el primero', async () => {
    const comprobantes = facturasA(101, 103).map((voucher) =>
      voucher.numero === 103 ? { ...voucher, detalleCompleto: false } : voucher,
    );
    const result = await missing({ boundaries: [bordesA(100)], records: comprobantes });

    expect(result.huecos.map(({ desde }) => desde)).toEqual([102]);
    expect(result.bordes.map(({ lado }) => lado)).toEqual(['fin']);
    expect(result.sinDetalle.map(({ numero }) => numero)).toEqual([103]);
    expect(result.revisado).toEqual([{ puntoVenta: 3, tipo: 1 }]);
  });
});

describe('checkVatBookCompleteness: numeración que no sigue las fechas', () => {
  /**
   * fe 20 y 22 en noviembre (pv 4); la 21 guardada con fecha 30/10 (el anterior del mes es mayor que el primero). La 19
   * y la 23, lejos del mes: confirman los bordes.
   */
  const desordenada = {
    boundaries: [
      {
        next: { fecha: '2026-12-12', fuente: 'arca', numero: 23 },
        previous: { fecha: '2026-10-30', fuente: 'arca', numero: 21 },
        puntoVenta: 4,
        tipo: 19,
      },
    ],
    records: [
      { detalleCompleto: true, fecha: '2026-11-01', numero: 20, puntoVenta: 4, tipo: 19 },
      { detalleCompleto: true, fecha: '2026-11-05', numero: 22, puntoVenta: 4, tipo: 19 },
    ],
  } satisfies Partial<VatBookCompletenessInput>;

  const afuera = (numero: number, fecha: string) => ({ fecha, numero, puntoVenta: 4, tipo: 19 });

  it('en la E, pide los que faltan en el mes y una tanda de anteriores desde el primero; en WSFEv1, nada', () => {
    // La 21 falta en el mes; hacia atrás, de la 19 a la 1 (menos de una tanda de 1000). El fin lo cierra la 23 (12/12).
    expect(exportLookups({ ...desordenada, lastNumbers: [], periodo: NOVEMBER })).toEqual([
      { numeros: [21, ...Array.from({ length: 19 }, (_, step) => 19 - step)], puntoVenta: 4, tipo: 19 },
    ]);
    // Ya buscados, no los vuelve a pedir.
    expect(
      exportLookups({
        ...desordenada,
        buscados: [21, 19].map((numero) => ({ numero, puntoVenta: 4, tipo: 19 })),
        lastNumbers: [],
        periodo: NOVEMBER,
      }),
    ).toEqual([]);
    expect(
      exportLookups({
        boundaries: [bordesA(100, 105)],
        lastNumbers: [],
        periodo: NOVEMBER,
        records: facturasA(101, 104),
      }),
    ).toEqual([]);
  });

  it('con lo de fuera del mes, no es un hueco ni un borde, y la serie sale en desordenadas con un par', async () => {
    const result = await check({
      ...desordenada,
      outOfPeriod: [afuera(19, '2026-10-15'), afuera(21, '2026-10-30')],
    });

    expect(result).toEqual({
      completo: true,
      desordenadas: [
        {
          dentro: { fecha: '2026-11-01', numero: 20 },
          fuera: { fecha: '2026-10-30', numero: 21 },
          puntoVenta: 4,
          tipo: 19,
        },
      ],
      revisado: [{ puntoVenta: 4, tipo: 19 }],
    });
  });

  it('sin buscarlo fuera del mes, el hueco y el borde siguen', async () => {
    const result = await missing(desordenada);

    expect(result.huecos.map(({ desde }) => desde)).toEqual([21]);
    expect(result.bordes.map(({ lado }) => lado)).toEqual(['inicio']);
    expect(result.desordenadas).toEqual([expect.objectContaining({ puntoVenta: 4, tipo: 19 })]);
  });

  it('uno con fecha del mes no cuenta como de afuera (guardado entre las dos lecturas): sigue siendo un hueco', async () => {
    const result = await missing({
      ...desordenada,
      outOfPeriod: [afuera(19, '2026-10-15'), afuera(21, '2026-11-03')],
    });

    expect(result.huecos.map(({ desde }) => desde)).toEqual([21]);
    expect(result.bordes).toEqual([]);
  });

  it('uno de afuera más lejos de lo que WSFEX deja cruzar no tapa el hueco', async () => {
    const result = await missing({
      ...desordenada,
      outOfPeriod: [afuera(19, '2026-10-15'), afuera(21, '2026-10-10')],
    });

    expect(result.huecos.map(({ desde }) => desde)).toEqual([21]);
  });

  it('en WSFEv1 (homologación reiniciada en testing), un número viejo de otro mes no tapa un hueco del mes', async () => {
    // fa 1 y 3 de noviembre, después del reinicio; la fa 2 guardada es vieja (de octubre, antes del reinicio).
    const result = await missing({
      boundaries: [bordesA(50, 4)],
      outOfPeriod: [{ fecha: '2026-10-10', numero: 2, puntoVenta: 3, tipo: 1 }],
      records: [
        { detalleCompleto: true, fecha: '2026-11-02', numero: 1, puntoVenta: 3, tipo: 1 },
        { detalleCompleto: true, fecha: '2026-11-04', numero: 3, puntoVenta: 3, tipo: 1 },
      ],
    });

    expect(result.huecos.map(({ desde }) => desde)).toEqual([2]);
    expect(
      exportLookups({
        boundaries: [bordesA(50, 4)],
        lastNumbers: [],
        periodo: NOVEMBER,
        records: facturasA(1, 3),
      }),
    ).toEqual([]);
  });
});

describe('checkVatBookCompleteness: los bordes de la E (WSFEX deja fechar 5 días antes o después del envío)', () => {
  const facturaE = (numero: number, fecha: string): PeriodVoucher => ({
    detalleCompleto: true,
    fecha,
    numero,
    puntoVenta: 4,
    tipo: 19,
  });
  const bordesE = (previous: { fecha: string; numero: number }, next: { fecha: string; numero: number }) => ({
    next: { ...next, fuente: 'arca' },
    previous: { ...previous, fuente: 'arca' },
    puntoVenta: 4,
    tipo: 19,
  });

  it('un siguiente a menos de 10 días del fin del mes no confirma el fin', async () => {
    const result = await missing({
      boundaries: [bordesE({ fecha: '2026-10-10', numero: 30 }, { fecha: '2026-12-02', numero: 32 })],
      records: [facturaE(31, '2026-11-28')],
    });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['fin']);
  });

  it('un anterior a menos de 10 días del comienzo del mes no confirma el inicio', async () => {
    const result = await missing({
      boundaries: [bordesE({ fecha: '2026-10-29', numero: 30 }, { fecha: '2026-12-15', numero: 32 })],
      records: [facturaE(31, '2026-11-03')],
    });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['inicio']);
  });

  it('los dos lejos del mes: completo', async () => {
    expect(
      await check({
        boundaries: [bordesE({ fecha: '2026-10-21', numero: 30 }, { fecha: '2026-12-11', numero: 32 })],
        records: [facturaE(31, '2026-11-03')],
      }),
    ).toEqual({ completo: true, revisado: [{ puntoVenta: 4, tipo: 19 }] });
  });
});

describe('checkVatBookCompleteness: una serie de la E que no se terminó de revisar', () => {
  it('va en sinRevisar, sin pedir un número que tal vez ya está guardado', async () => {
    const result = await missing({
      boundaries: [{ previous: { fecha: '2026-10-29', fuente: 'arca', numero: 30 }, puntoVenta: 4, tipo: 19 }],
      records: [{ detalleCompleto: true, fecha: '2026-11-03', numero: 31, puntoVenta: 4, tipo: 19 }],
      sinTerminar: [{ puntoVenta: 4, tipo: 19 }],
    });

    expect(result.sinRevisar).toEqual([{ puntoVenta: 4, tipo: 19 }]);
    expect(result.bordes).toEqual([]);
  });
});
