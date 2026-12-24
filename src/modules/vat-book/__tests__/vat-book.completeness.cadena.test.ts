import { describe, expect, it } from 'vitest';

import { first } from '../../../testing/indices';
import type { LastNumber, PeriodBoundary } from '../../vouchers/voucher-record-store';
import type { PeriodVoucher } from '../../vouchers/voucher-series';
import {
  checkVatBookCompleteness,
  exportLookups,
  type VatBookCompleteness,
  type VatBookCompletenessInput,
} from '../vat-book.completeness';

/*
 * La E en el Libro IVA de noviembre: la cadena de anteriores y siguientes guardados fuera del mes, lo que hay que
 * buscar en la base y la numeración que no sigue a las fechas. WSFEX deja fechar 5 días antes o después del envío, así
 * que una E cruza el mes hasta 10 días: del 22/10 al 10/12. Lo de WSFEv1 está en vat-book.completeness.test.ts.
 */

const NOVEMBER = { desde: '2026-11-01', hasta: '2026-11-30' } as const;

/** Pasada la ventana de fechas (10/12): lo que dice ARCA ya no puede cambiar con fecha de noviembre. */
const AFTER_WINDOW = '2026-12-15T12:00:00.000Z';

/** Una E del punto de venta 4 (fe, o `tipo` 21 para la nce), con el detalle completo. */
const e = (numero: number, fecha: string, tipo = 19, puntoVenta = 4): PeriodVoucher => ({
  detalleCompleto: true,
  fecha,
  numero,
  puntoVenta,
  tipo,
});

type Neighbor = { readonly fecha: string; readonly numero: number };

const vecinos = (previous?: Neighbor, next?: Neighbor, tipo = 19, puntoVenta = 4): PeriodBoundary => ({
  ...(previous === undefined ? {} : { previous: { ...previous, fuente: 'arca' } }),
  ...(next === undefined ? {} : { next: { ...next, fuente: 'arca' } }),
  puntoVenta,
  tipo,
});

const ultimo = (numero: number, consultadoEl = AFTER_WINDOW, tipo = 19, puntoVenta = 4): LastNumber => ({
  consultadoEl,
  numero,
  puntoVenta,
  tipo,
});

const input = (parts: Partial<VatBookCompletenessInput>): VatBookCompletenessInput => ({
  boundaries: [],
  environment: 'produccion',
  lastNumbers: [],
  periodo: NOVEMBER,
  records: [],
  ...parts,
});

function incomplete(parts: Partial<VatBookCompletenessInput>): Extract<VatBookCompleteness, { completo: false }> {
  const result = checkVatBookCompleteness(input(parts));

  if (result.completo) {
    throw new Error('Dio completo y no lo está.');
  }

  return result;
}

/** De `from` a `to`, de a uno, en ese orden. */
const range = (from: number, to: number): number[] =>
  Array.from({ length: Math.abs(to - from) + 1 }, (_, step) => (from <= to ? from + step : from - step));

describe('la E sin comprobantes en el mes', () => {
  it('solo la conoce `ultimos` y ARCA dijo 0 pasada la ventana: completo, sin buscar nada', () => {
    const parts = { lastNumbers: [ultimo(0)] };

    expect(exportLookups(input(parts))).toEqual([]);
    expect(checkVatBookCompleteness(input(parts))).toEqual({ completo: true, revisado: [{ puntoVenta: 4, tipo: 19 }] });
  });

  it('solo la conoce `ultimos` y ARCA dijo 5: no sé si emitiste en noviembre', () => {
    expect(incomplete({ lastNumbers: [ultimo(5)] }).bordes).toEqual([
      { comando: expect.stringMatching(/^arcli ultimos fe --pv 4\b/), lado: 'mes', puntoVenta: 4, tipo: 19 },
    ]);
  });

  it('solo con el anterior, lejos del mes: busca los siguientes desde el que le sigue', () => {
    const parts = { boundaries: [vecinos({ fecha: '2026-10-10', numero: 30 })] };

    expect(exportLookups(input(parts))).toEqual([{ numeros: range(31, 1030), puntoVenta: 4, tipo: 19 }]);
    expect(incomplete(parts).bordes.map(({ lado }) => lado)).toEqual(['mes']);
  });

  it('solo con el siguiente, cerca del mes: busca los anteriores a él y los que le siguen', () => {
    const parts = { boundaries: [vecinos(undefined, { fecha: '2026-12-03', numero: 5 })] };

    expect(exportLookups(input(parts))).toEqual([
      { numeros: [...range(4, 1), ...range(6, 1005)], puntoVenta: 4, tipo: 19 },
    ]);

    const { bordes } = incomplete(parts);

    expect(bordes.map(({ lado }) => lado)).toEqual(['mes', 'mes']);
    expect(first(bordes).comando).toMatch(/^arcli consultar fe 4 --pv 4\b/);
  });
});

describe('la cadena de la E: bordes de fecha y de número', () => {
  it('un último de ARCA menor que lo guardado quedó viejo: no frena la búsqueda de los siguientes', () => {
    const parts = {
      boundaries: [vecinos({ fecha: '2026-10-10', numero: 30 }, { fecha: '2026-12-02', numero: 33 })],
      lastNumbers: [ultimo(32)],
      records: [e(31, '2026-11-15'), e(32, '2026-11-20')],
    };

    expect(first(exportLookups(input(parts))).numeros).toContain(34);
  });

  it('un anterior justo 10 días antes del mes (22/10) no confirma el inicio: pudo haber uno después con fecha del mes', () => {
    const result = incomplete({
      boundaries: [vecinos({ fecha: '2026-10-22', numero: 30 }, { fecha: '2026-12-25', numero: 32 })],
      records: [e(31, '2026-11-15')],
    });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['inicio']);
  });

  it('un siguiente justo 10 días después del mes (10/12) no confirma el fin', () => {
    const result = incomplete({
      boundaries: [vecinos({ fecha: '2026-10-10', numero: 30 }, { fecha: '2026-12-10', numero: 32 })],
      records: [e(31, '2026-11-15')],
    });

    expect(result.bordes.map(({ lado }) => lado)).toEqual(['fin']);
  });

  it('la cadena hacia atrás llega al 1 y el 1 no está guardado: lo pide', () => {
    const result = incomplete({
      boundaries: [vecinos({ fecha: '2026-10-25', numero: 2 }, { fecha: '2026-12-25', numero: 4 })],
      records: [e(3, '2026-11-02')],
    });

    expect(result.bordes).toEqual([
      { comando: expect.stringMatching(/^arcli consultar fe 1 --pv 4\b/), lado: 'inicio', puntoVenta: 4, tipo: 19 },
    ]);
  });

  it('hacia adelante pide una tanda desde el que falta hasta el último que dijo ARCA, en orden', () => {
    expect(
      exportLookups(
        input({
          boundaries: [vecinos({ fecha: '2026-10-10', numero: 30 }, { fecha: '2026-12-02', numero: 32 })],
          lastNumbers: [ultimo(40)],
          records: [e(31, '2026-11-15')],
        }),
      ),
    ).toEqual([{ numeros: range(33, 40), puntoVenta: 4, tipo: 19 }]);
  });

  it('ARCA dijo, pasada la ventana, que el último es el último guardado: no falta nada', () => {
    expect(
      checkVatBookCompleteness(
        input({
          boundaries: [vecinos({ fecha: '2026-10-10', numero: 30 })],
          lastNumbers: [ultimo(31)],
          records: [e(31, '2026-11-15')],
        }),
      ),
    ).toEqual({ completo: true, revisado: [{ puntoVenta: 4, tipo: 19 }] });
  });

  it('ARCA dijo uno más que el último guardado: el fin pide traerlo', () => {
    const result = incomplete({
      boundaries: [vecinos({ fecha: '2026-10-10', numero: 30 })],
      lastNumbers: [ultimo(32)],
      records: [e(31, '2026-11-15')],
    });

    expect(result.bordes).toEqual([
      {
        comando: expect.stringMatching(/^arcli ultimos fe --pv 4 --cantidad 2\b/),
        lado: 'fin',
        puntoVenta: 4,
        tipo: 19,
      },
    ]);
  });
});

describe('lo guardado fuera del mes que tapa un hueco', () => {
  /** fe 20 y 22 en noviembre; la 19 y la 23 lejos del mes. */
  const around = { boundaries: [vecinos({ fecha: '2026-10-01', numero: 19 }, { fecha: '2026-12-25', numero: 23 })] };

  it.each([
    ['2026-10-22', []],
    ['2026-12-10', []],
    ['2026-10-21', [21]],
    ['2026-12-11', [21]],
  ])('la 21 con fecha %s (WSFEX cruza hasta 10 días): huecos %j', (fecha, huecos) => {
    const result = checkVatBookCompleteness(
      input({ ...around, outOfPeriod: [e(21, fecha)], records: [e(20, '2026-11-01'), e(22, '2026-11-05')] }),
    );

    expect(result.completo ? [] : result.huecos.map(({ desde }) => desde)).toEqual(huecos);
  });

  it.each(['2026-11-01', '2026-11-30'])(
    'uno guardado entre las dos lecturas con fecha %s es del mes, no de afuera: el hueco sigue',
    (fecha) => {
      const result = incomplete({
        ...around,
        outOfPeriod: [e(21, fecha)],
        records: [e(20, '2026-11-01'), e(22, '2026-11-05')],
      });

      expect(result.huecos.map(({ desde }) => desde)).toEqual([21]);
    },
  );

  it('lo traído de la cadena antes del primero y después del último del mes no son huecos del mes', () => {
    const result = incomplete({
      boundaries: [vecinos({ fecha: '2026-10-28', numero: 29 }, { fecha: '2026-12-03', numero: 33 })],
      outOfPeriod: [e(29, '2026-10-28'), e(33, '2026-12-03')],
      records: [e(31, '2026-11-15')],
    });

    expect(result.huecos).toEqual([]);
  });
});

describe('la numeración de la E que no sigue a las fechas', () => {
  it('un hueco de varios en una serie desordenada: pide todos los del medio, en orden', () => {
    const [lookup] = exportLookups(
      input({
        boundaries: [vecinos({ fecha: '2026-10-30', numero: 25 }, { fecha: '2026-12-25', numero: 26 })],
        records: [e(20, '2026-11-01'), e(24, '2026-11-05')],
      }),
    );

    expect(lookup?.numeros.slice(0, 3)).toEqual([21, 22, 23]);
  });

  it('el par usa el de afuera que cae entre el primero y el último del mes, no uno de la cadena', () => {
    // La 19 (antes de la 20) y la 23 (después de la 22) son de la cadena: con fechas fuera del mes no muestran desorden.
    const result = checkVatBookCompleteness(
      input({
        boundaries: [vecinos({ fecha: '2026-10-30', numero: 21 }, { fecha: '2026-12-02', numero: 23 })],
        outOfPeriod: [e(19, '2026-10-28'), e(23, '2026-12-02'), e(21, '2026-10-30')],
        records: [e(20, '2026-11-01'), e(22, '2026-11-05')],
      }),
    );

    expect(result.desordenadas).toEqual([
      {
        dentro: { fecha: '2026-11-01', numero: 20 },
        fuera: { fecha: '2026-10-30', numero: 21 },
        puntoVenta: 4,
        tipo: 19,
      },
    ]);
  });

  /** fe 20 y 22 en noviembre; la 21 tiene fecha 01/12 (WSFEX lo deja) y es la siguiente al mes. */
  const crossedByNext = {
    boundaries: [vecinos({ fecha: '2026-10-10', numero: 19 }, { fecha: '2026-12-01', numero: 21 })],
    outOfPeriod: [e(21, '2026-12-01')],
    records: [e(20, '2026-11-01'), e(22, '2026-11-05')],
  };

  it('desordenada por el siguiente: la 21 de diciembre no es un hueco y la serie sale en desordenadas', () => {
    const result = incomplete(crossedByNext);

    expect(result.huecos).toEqual([]);
    expect(result.desordenadas?.map(({ fuera }) => fuera)).toEqual([{ fecha: '2026-12-01', numero: 21 }]);
  });

  it('desordenada por el siguiente: el par es la 21 de diciembre y la 22 de noviembre, no la 20', () => {
    expect(incomplete(crossedByNext).desordenadas).toEqual([
      {
        dentro: { fecha: '2026-11-05', numero: 22 },
        fuera: { fecha: '2026-12-01', numero: 21 },
        puntoVenta: 4,
        tipo: 19,
      },
    ]);
  });
});

describe('cada serie de la E con lo suyo', () => {
  it('dos series en sinTerminar o no: la que se terminó de revisar sigue pidiendo sus bordes', () => {
    const result = incomplete({
      boundaries: [
        vecinos({ fecha: '2026-10-29', numero: 30 }),
        vecinos({ fecha: '2026-10-29', numero: 30 }, undefined, 19, 5),
      ],
      records: [e(31, '2026-11-03'), e(31, '2026-11-03', 19, 5)],
      sinTerminar: [{ puntoVenta: 4, tipo: 19 }],
    });

    expect(result.sinRevisar).toEqual([{ puntoVenta: 4, tipo: 19 }]);
    expect(result.bordes.map(({ lado, puntoVenta }) => [puntoVenta, lado])).toEqual([
      [5, 'inicio'],
      [5, 'fin'],
    ]);
  });

  it('la fe y la nce del pv 4: los vecinos, lo de afuera y lo ya buscado de la fe no cuentan para la nce', () => {
    expect(
      exportLookups(
        input({
          boundaries: [
            vecinos({ fecha: '2026-10-10', numero: 30 }, { fecha: '2026-12-20', numero: 32 }),
            vecinos(undefined, { fecha: '2026-12-20', numero: 32 }, 21),
          ],
          buscados: [{ numero: 30, puntoVenta: 4, tipo: 19 }],
          outOfPeriod: [e(30, '2026-10-10')],
          records: [e(31, '2026-11-03'), e(31, '2026-11-03', 21)],
        }),
      ),
    ).toEqual([{ numeros: range(30, 1), puntoVenta: 4, tipo: 21 }]);
  });
});
