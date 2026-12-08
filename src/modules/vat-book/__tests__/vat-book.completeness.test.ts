import { describe, expect, it } from 'vitest';

import { first } from '../../../testing/indices';

import {
  type LastNumber,
  loadVatBookCompleteness,
  type PeriodBoundary,
  type PeriodVoucher,
  type VatBookCompleteness,
  type VatBookCompletenessInput,
} from './vat-book.pending';

/*
 * Qué falta para que noviembre esté entero (diseño §4, la parte pura): huecos, bordes del mes sin confirmar y
 * comprobantes sin el detalle. Que los reemplazados no cuenten lo hace la lectura (`findByPeriod`, PR 1) y el nombre que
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
  ...(anterior === undefined ? {} : { anterior: { fecha: '2026-10-31', numero: anterior } }),
  puntoVenta: 3,
  ...(siguiente === undefined ? {} : { siguiente: { fecha: '2026-12-01', numero: siguiente } }),
  tipo: 1,
});

const ultimoA = (numero: number, consultadoEl: string): LastNumber => ({
  consultadoEl,
  numero,
  puntoVenta: 3,
  tipo: 1,
});

async function check(input: Partial<VatBookCompletenessInput>): Promise<VatBookCompleteness> {
  const { checkVatBookCompleteness } = await loadVatBookCompleteness();

  return checkVatBookCompleteness({ bordes: [], comprobantes: [], periodo: NOVEMBER, ultimosNumeros: [], ...input });
}

/** El resultado incompleto, o falla diciendo que dio completo. */
async function missing(input: Partial<VatBookCompletenessInput>) {
  const result = await check(input);

  if (result.completo) {
    throw new Error('Dio completo y no lo está.');
  }

  return result;
}

describe('checkVatBookCompleteness: el mes entero', () => {
  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('con el anterior y el siguiente guardados fuera del mes y sin huecos, está completo', async () => {
    expect(await check({ bordes: [bordesA(100, 105)], comprobantes: facturasA(101, 102, 103, 104) })).toEqual({
      completo: true,
      revisado: [{ puntoVenta: 3, tipo: 1 }],
    });
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('si el primero del mes es el 1, no necesita el anterior', async () => {
    const result = await check({ bordes: [bordesA(undefined, 3)], comprobantes: facturasA(1, 2) });

    expect(result).toEqual({ completo: true, revisado: [{ puntoVenta: 3, tipo: 1 }] });
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('cada tipo y punto de venta tiene su numeración: no se mezclan', async () => {
    const otherPointOfSale = facturasA(3, 4).map((voucher) => ({ ...voucher, puntoVenta: 4 }));
    const result = await check({
      bordes: [bordesA(undefined, 3), { ...bordesA(2, 5), puntoVenta: 4 }],
      comprobantes: [...facturasA(1, 2), ...otherPointOfSale],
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
  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('un número que falta en el medio, con el comando que lo trae de ARCA', async () => {
    const result = await missing({ bordes: [bordesA(100, 105)], comprobantes: facturasA(101, 102, 104) });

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

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('los números seguidos que faltan van en un rango con un solo comando; dos huecos son dos', async () => {
    const result = await missing({ bordes: [bordesA(100, 111)], comprobantes: facturasA(101, 105, 108, 110) });

    expect(result.huecos.map(({ desde, hasta }) => [desde, hasta])).toEqual([
      [102, 104],
      [106, 107],
      [109, 109],
    ]);
    expect(first(result.huecos).comando).toMatch(/^arcli \S+ fa\b.*--pv 3\b/);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('en una E el comando usa el atajo fe', async () => {
    const result = await missing({
      bordes: [
        {
          anterior: { fecha: '2026-10-20', numero: 30 },
          puntoVenta: 4,
          siguiente: { fecha: '2026-12-02', numero: 34 },
          tipo: 19,
        },
      ],
      comprobantes: [
        { detalleCompleto: true, fecha: '2026-11-03', numero: 31, puntoVenta: 4, tipo: 19 },
        { detalleCompleto: true, fecha: '2026-11-21', numero: 33, puntoVenta: 4, tipo: 19 },
      ],
    });

    expect(first(result.huecos).comando).toMatch(/^arcli consultar fe 32 --pv 4\b/);
  });
});

describe('checkVatBookCompleteness: los bordes del mes', () => {
  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('falta el anterior al primero: puede haber del mes antes', async () => {
    const result = await missing({ bordes: [bordesA(undefined, 105)], comprobantes: facturasA(101, 102, 103, 104) });

    expect(result.bordes).toEqual([
      { comando: expect.stringMatching(/^arcli consultar fa 100 --pv 3\b/), lado: 'inicio', puntoVenta: 3, tipo: 1 },
    ]);
    expect(result.huecos).toEqual([]);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('el anterior guardado no es el inmediato (98 antes del 101): tampoco alcanza', async () => {
    const result = await missing({ bordes: [bordesA(98, 105)], comprobantes: facturasA(101, 102, 103, 104) });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['inicio']);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('falta el siguiente al último y no hay últimos números: puede haber del mes después', async () => {
    const result = await missing({ bordes: [bordesA(100)], comprobantes: facturasA(101, 102, 103, 104) });

    expect(result.bordes).toEqual([
      { comando: expect.stringMatching(/^arcli ultimos fa --pv 3\b/), lado: 'fin', puntoVenta: 3, tipo: 1 },
    ]);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('sin el siguiente alcanza con que ARCA haya dicho, después del mes, que el último era ese', async () => {
    const result = await check({
      bordes: [bordesA(100)],
      comprobantes: facturasA(101, 102, 103, 104),
      ultimosNumeros: [ultimoA(104, '2026-12-02T15:00:00.000Z')],
    });

    expect(result).toEqual({ completo: true, revisado: [{ puntoVenta: 3, tipo: 1 }] });
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('si ARCA lo dijo antes del fin del mes no alcanza: después pudo haber otros', async () => {
    const result = await missing({
      bordes: [bordesA(100)],
      comprobantes: facturasA(101, 102, 103, 104),
      ultimosNumeros: [ultimoA(104, '2026-11-29T15:00:00.000Z')],
    });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['fin']);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('el fin del mes es el de la Argentina: 02:30 UTC del 1 todavía es noviembre', async () => {
    const at = (consultadoEl: string) =>
      check({
        bordes: [bordesA(100)],
        comprobantes: facturasA(101, 102),
        ultimosNumeros: [ultimoA(102, consultadoEl)],
      });

    // 23:30 del 30/11 en la Argentina (UTC−3): el mes no terminó. 00:30 del 1/12: sí.
    expect((await at('2026-12-01T02:30:00.000Z')).completo).toBe(false);
    expect((await at('2026-12-01T03:30:00.000Z')).completo).toBe(true);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('si ARCA dijo un último mayor, faltan los del medio aunque lo haya dicho después del mes', async () => {
    const result = await missing({
      bordes: [bordesA(100)],
      comprobantes: facturasA(101, 102, 103, 104),
      ultimosNumeros: [ultimoA(106, '2026-12-02T15:00:00.000Z')],
    });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['fin']);
  });
});

describe('checkVatBookCompleteness: tipos y puntos de venta sin comprobantes en el mes', () => {
  /** Notas de crédito B del punto de venta 3: la última guardada es de octubre. */
  const notasB = (siguiente?: number): PeriodBoundary => ({
    anterior: { fecha: '2026-10-15', numero: 40 },
    puntoVenta: 3,
    ...(siguiente === undefined ? {} : { siguiente: { fecha: '2026-12-03', numero: siguiente } }),
    tipo: 8,
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('conocido por la base y sin nada que confirme que no hubo: no sé si emitiste en noviembre', async () => {
    const result = await missing({ bordes: [notasB()] });

    expect(result.bordes).toEqual([
      { comando: expect.stringMatching(/^arcli ultimos ncb --pv 3\b/), lado: 'mes', puntoVenta: 3, tipo: 8 },
    ]);
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('el siguiente al último de octubre es de diciembre: no hubo en noviembre', async () => {
    expect(await check({ bordes: [notasB(41)] })).toEqual({ completo: true, revisado: [{ puntoVenta: 3, tipo: 8 }] });
  });

  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('ARCA dijo después del mes que el último sigue siendo el de octubre: no hubo en noviembre', async () => {
    const result = await check({
      bordes: [notasB()],
      ultimosNumeros: [{ consultadoEl: '2026-12-05T12:00:00.000Z', numero: 40, puntoVenta: 3, tipo: 8 }],
    });

    expect(result).toEqual({ completo: true, revisado: [{ puntoVenta: 3, tipo: 8 }] });
  });
});

describe('checkVatBookCompleteness: sin el detalle', () => {
  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('los que no tienen el detalle completo, o no se sabe, con el comando que lo trae de ARCA', async () => {
    // 102 dice que no está completo; 103 no lo dice ("no se sabe", como lo guardado antes del detalle).
    const comprobantes = facturasA(101, 102, 103).map(({ detalleCompleto, ...voucher }) => {
      if (voucher.numero === 103) return voucher;

      return { ...voucher, detalleCompleto: voucher.numero === 101 && detalleCompleto === true };
    });
    const result = await missing({ bordes: [bordesA(100, 104)], comprobantes });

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
  // Tests primero (Libro IVA, PR 2): pasa a it() al implementarlo.
  it.fails('dice todos los problemas de una vez, no el primero', async () => {
    const comprobantes = facturasA(101, 103).map((voucher) =>
      voucher.numero === 103 ? { ...voucher, detalleCompleto: false } : voucher,
    );
    const result = await missing({ bordes: [bordesA(100)], comprobantes });

    expect(result.huecos.map(({ desde }) => desde)).toEqual([102]);
    expect(result.bordes.map(({ lado }) => lado)).toEqual(['fin']);
    expect(result.sinDetalle.map(({ numero }) => numero)).toEqual([103]);
    expect(result.revisado).toEqual([{ puntoVenta: 3, tipo: 1 }]);
  });
});
