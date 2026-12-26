import { describe, expect, it, vi } from 'vitest';

import { comprobantes, inputError, keysOf, type PeriodVouchersJson, voucherFor } from './comprobantes.fixture';
import { json, seed, useVatBookCommand } from './libro-iva.fixture';

/** Tests de `arcli comprobantes`: qué días son cada forma de pedir el período, en hora argentina. */

useVatBookCommand();

/** El período resuelto del `--json`, con el reloj en esa hora (ISO UTC). */
async function periodAt(now: string, ...args: readonly string[]) {
  vi.setSystemTime(new Date(now));

  return json<PeriodVouchersJson>(await comprobantes(...args, '--json')).periodo;
}

/** Martes 15/12/2026 al mediodía argentino. */
const TUESDAY = '2026-12-15T15:00:00Z';

interface PeriodCase {
  readonly args: readonly string[];
  readonly desde: string;
  readonly hasta: string;
  readonly name: string;
  readonly now?: string;
}

const PERIODS: readonly PeriodCase[] = [
  { args: [], desde: '2026-12-01', hasta: '2026-12-31', name: 'sin --periodo, el mes en curso' },
  { args: ['--periodo', 'hoy'], desde: '2026-12-15', hasta: '2026-12-15', name: 'hoy' },
  { args: ['--periodo', 'ayer'], desde: '2026-12-14', hasta: '2026-12-14', name: 'ayer' },
  { args: ['--periodo', 'semana'], desde: '2026-12-14', hasta: '2026-12-20', name: 'semana: de lunes a domingo' },
  { args: ['--periodo', 'mes'], desde: '2026-12-01', hasta: '2026-12-31', name: 'mes' },
  { args: ['--periodo', 'mes-actual'], desde: '2026-12-01', hasta: '2026-12-31', name: 'mes-actual, igual que mes' },
  { args: ['--periodo', 'mes-pasado'], desde: '2026-11-01', hasta: '2026-11-30', name: 'mes-pasado' },
  { args: ['--periodo', 'año'], desde: '2026-01-01', hasta: '2026-12-31', name: 'año' },
  { args: ['--periodo', 'anio'], desde: '2026-01-01', hasta: '2026-12-31', name: 'anio, para quien no tiene la ñ' },
  { args: ['--periodo', '5/11/2026'], desde: '2026-11-05', hasta: '2026-11-05', name: 'un día, D/MM/YYYY' },
  { args: ['--periodo', '5-11-26'], desde: '2026-11-05', hasta: '2026-11-05', name: 'un día, D-MM-YY' },
  { args: ['--periodo', '5/11'], desde: '2026-11-05', hasta: '2026-11-05', name: 'un día sin el año' },
  { args: ['--periodo', '11/2026'], desde: '2026-11-01', hasta: '2026-11-30', name: 'un mes, MM/AAAA' },
  { args: ['--periodo', '2026-11'], desde: '2026-11-01', hasta: '2026-11-30', name: 'un mes, AAAA-MM' },
  { args: ['--periodo', '202611'], desde: '2026-11-01', hasta: '2026-11-30', name: 'un mes, AAAAMM' },
  { args: ['--periodo', '2025'], desde: '2025-01-01', hasta: '2025-12-31', name: 'un año, AAAA' },
  {
    args: ['--desde', '20/10/2026', '--hasta', '5/11/2026'],
    desde: '2026-10-20',
    hasta: '2026-11-05',
    name: '--desde y --hasta',
  },
  {
    args: ['--desde', '5/11/2026', '--hasta', '5/11/2026'],
    desde: '2026-11-05',
    hasta: '2026-11-05',
    name: '--desde y --hasta el mismo día',
  },
  {
    args: ['--desde', 'mes-pasado', '--hasta', 'ayer'],
    desde: '2026-11-01',
    hasta: '2026-12-14',
    name: '--desde y --hasta con las palabras de los otros rangos',
  },
  { args: ['--desde', '20/10/2026'], desde: '2026-10-20', hasta: '2026-12-15', name: 'solo --desde, hasta hoy' },
];

const CALENDAR_EDGES: readonly PeriodCase[] = [
  {
    args: ['--periodo', 'ayer'],
    desde: '2026-12-31',
    hasta: '2026-12-31',
    name: 'ayer, el 1/1',
    now: '2027-01-01T15:00:00Z',
  },
  {
    args: ['--periodo', 'semana'],
    desde: '2026-12-14',
    hasta: '2026-12-20',
    name: 'semana, un lunes',
    now: '2026-12-14T15:00:00Z',
  },
  {
    args: ['--periodo', 'semana'],
    desde: '2026-12-14',
    hasta: '2026-12-20',
    name: 'semana, un domingo: la que termina, no la que viene',
    now: '2026-12-20T15:00:00Z',
  },
  {
    args: ['--periodo', 'semana'],
    desde: '2026-11-30',
    hasta: '2026-12-06',
    name: 'semana que empieza en el mes anterior',
    now: '2026-12-02T15:00:00Z',
  },
  {
    args: ['--periodo', 'semana'],
    desde: '2026-12-28',
    hasta: '2027-01-03',
    name: 'semana que cruza de año',
    now: '2027-01-01T15:00:00Z',
  },
  {
    args: ['--periodo', 'mes'],
    desde: '2028-02-01',
    hasta: '2028-02-29',
    name: 'mes, en febrero bisiesto',
    now: '2028-02-10T15:00:00Z',
  },
  {
    args: ['--periodo', '02/2028'],
    desde: '2028-02-01',
    hasta: '2028-02-29',
    name: 'febrero bisiesto, escrito',
    now: '2028-03-10T15:00:00Z',
  },
  {
    args: ['--periodo', '02/2027'],
    desde: '2027-02-01',
    hasta: '2027-02-28',
    name: 'febrero no bisiesto',
    now: '2028-03-10T15:00:00Z',
  },
];

/** Las 23:30 argentinas: en UTC ya son las 02:30 del día siguiente. */
const LATE_NIGHT: readonly PeriodCase[] = [
  { args: ['--periodo', 'hoy'], desde: '2026-11-30', hasta: '2026-11-30', name: 'hoy', now: '2026-12-01T02:30:00Z' },
  { args: ['--periodo', 'ayer'], desde: '2026-11-29', hasta: '2026-11-29', name: 'ayer', now: '2026-12-01T02:30:00Z' },
  { args: [], desde: '2026-11-01', hasta: '2026-11-30', name: 'el mes en curso', now: '2026-12-01T02:30:00Z' },
  {
    args: ['--periodo', 'semana'],
    desde: '2026-12-14',
    hasta: '2026-12-20',
    name: 'semana, un domingo',
    now: '2026-12-21T02:30:00Z',
  },
  {
    args: ['--periodo', 'año'],
    desde: '2026-01-01',
    hasta: '2026-12-31',
    name: 'año, el 31/12',
    now: '2027-01-01T02:30:00Z',
  },
  {
    args: ['--desde', '20/11/2026'],
    desde: '2026-11-20',
    hasta: '2026-11-30',
    name: 'solo --desde, hasta hoy',
    now: '2026-12-01T02:30:00Z',
  },
];

describe('arcli comprobantes: el período', () => {
  it.each(PERIODS)('$name', async ({ args, desde, hasta }) => {
    expect(await periodAt(TUESDAY, ...args)).toEqual({ desde, hasta });
  });

  it.each(CALENDAR_EDGES)('$name', async ({ args, desde, hasta, now = TUESDAY }) => {
    expect(await periodAt(now, ...args)).toEqual({ desde, hasta });
  });

  it.each(LATE_NIGHT)('a las 23:30 argentinas: $name', async ({ args, desde, hasta, now = TUESDAY }) => {
    expect(await periodAt(now, ...args)).toEqual({ desde, hasta });
  });

  it.each([
    ['--periodo', ['--periodo', '11/2026']],
    ['--desde y --hasta', ['--desde', '1/11/2026', '--hasta', '30/11/2026']],
  ])('%s: entran el primer y el último día, y no los de al lado', async (_name, args) => {
    await seed([
      voucherFor(1, 10_000, { fecha: '2026-10-31', numero: 100 }),
      voucherFor(1, 10_000, { fecha: '2026-11-01', numero: 101 }),
      voucherFor(1, 10_000, { fecha: '2026-11-30', numero: 102 }),
      voucherFor(1, 10_000, { fecha: '2026-12-01', numero: 103 }),
    ]);

    expect(keysOf(json<PeriodVouchersJson>(await comprobantes(...args, '--json')))).toEqual(['1 3-101', '1 3-102']);
  });
});

describe('arcli comprobantes: un período que no se entiende', () => {
  it.each(['13/2026', '2026-13', '202600', '31/11/2026', 'quincena'])(
    '--periodo %s es un error de entrada que lo nombra',
    async (periodo) => {
      expect(await inputError('--periodo', periodo)).toContain(periodo);
    },
  );

  it.each(['1999', '1026', '11/1999', '15/11/1999'])(
    '--periodo %s es de antes del 2000: error de entrada',
    async (periodo) => {
      const error = await inputError('--periodo', periodo);

      expect(error).toContain(periodo);
      expect(error).toContain('2000');
    },
  );

  it('--hasta solo: pide el --desde', async () => {
    expect(await inputError('--hasta', '5/11/2026')).toContain('--desde');
  });

  it.each([
    ['--desde', ['--desde', '1/11/2026']],
    ['--hasta', ['--desde', '1/11/2026', '--hasta', '5/11/2026']],
  ])('--periodo con %s: no se sabe cuál vale', async (flag, args) => {
    const error = await inputError('--periodo', 'mes', ...args);

    expect(error).toContain('--periodo');
    expect(error).toContain(flag);
  });

  it.each([
    ['mayor que --hasta', ['--desde', '6/11/2026', '--hasta', '5/11/2026']],
    ['después de hoy y sin --hasta', ['--desde', '16/12/2026']],
  ])('--desde %s es un error de entrada', async (_name, args) => {
    expect(await inputError(...args)).toContain('--desde');
  });

  it('una fecha que no existe en --desde es un error de entrada que la nombra', async () => {
    expect(await inputError('--desde', '31/11/2026', '--hasta', '5/12/2026')).toContain('31/11/2026');
  });
});
