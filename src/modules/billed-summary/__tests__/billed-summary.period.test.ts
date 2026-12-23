import { afterEach, describe, expect, it, vi } from 'vitest';

import { isRecategorizationMonth, lastTwelveMonths, summaryPeriod } from '../billed-summary.period';

/** Los 12 meses de la recategorización (RG 4309/2018, arts. 18 a 21) y los corridos de la exclusión. */

const noon = (day: string) => new Date(`${day}T15:00:00Z`);

afterEach(() => vi.unstubAllEnvs());

// Tests primero: pasan a `it` con la implementación.
describe('summaryPeriod', () => {
  it.fails.each([
    ['2026-01-01', { cierre: '2026-06-30', desde: '2025-07-01', hasta: '2026-01-01' }],
    ['2026-06-30', { cierre: '2026-06-30', desde: '2025-07-01', hasta: '2026-06-30' }],
    ['2026-07-01', { cierre: '2026-12-31', desde: '2026-01-01', hasta: '2026-07-01' }],
    ['2026-12-31', { cierre: '2026-12-31', desde: '2026-01-01', hasta: '2026-12-31' }],
  ])('el %s, el que cierra con el semestre en curso, hasta hoy', (day, expected) => {
    expect(summaryPeriod(noon(day), false)).toEqual(expected);
  });

  it.fails.each([
    ['2026-01-01', '2025-01-01', '2025-12-31'],
    ['2026-06-30', '2025-01-01', '2025-12-31'],
    ['2026-07-01', '2025-07-01', '2026-06-30'],
    ['2026-12-31', '2025-07-01', '2026-06-30'],
  ])('el %s con --anterior, el que ya cerró, entero', (day, desde, cierre) => {
    expect(summaryPeriod(noon(day), true)).toEqual({ cierre, desde, hasta: cierre });
  });

  it.fails.each(['UTC', 'Asia/Tokyo'])('"hoy" es el de la Argentina con el equipo en %s', (zone) => {
    vi.stubEnv('TZ', zone);

    // Las 23:30 del 31/12 en Buenos Aires: afuera ya es 1/1.
    expect(summaryPeriod(new Date('2027-01-01T02:30:00Z'), false)).toEqual({
      cierre: '2026-12-31',
      desde: '2026-01-01',
      hasta: '2026-12-31',
    });
  });
});

it.fails.each([
  ['2026-12-23', '2025-12-24'],
  ['2026-12-31', '2026-01-01'],
  ['2028-02-29', '2027-03-01'],
])('los últimos 12 meses corridos al %s empiezan el %s', (day, desde) => {
  expect(lastTwelveMonths(noon(day))).toEqual({ desde, hasta: day });
});

it.fails('los meses del trámite son enero, febrero, julio y agosto', () => {
  const months = Array.from({ length: 12 }, (_, index) => index + 1);

  expect(months.filter((month) => isRecategorizationMonth(noon(`2026-${String(month).padStart(2, '0')}-15`)))).toEqual([
    1, 2, 7, 8,
  ]);
});
