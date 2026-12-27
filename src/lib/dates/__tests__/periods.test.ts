import { describe, expect, it } from 'vitest';

import { addMonthsToArcaPeriod, monthArcaPeriod } from '../periods';

describe('monthArcaPeriod', () => {
  it.each([
    ['2027-03-31T15:00:00Z', 1, '20270201', '20270228'],
    ['2027-01-15T15:00:00Z', 1, '20261201', '20261231'],
    ['2027-01-15T15:00:00Z', 0, '20270101', '20270131'],
    ['2026-12-15T15:00:00Z', -1, '20270101', '20270131'],
    // Todavía es el 31 en Argentina.
    ['2027-02-01T02:00:00Z', 0, '20270101', '20270131'],
  ])('en %s, %i meses antes', (now, monthsAgo, from, to) => {
    expect(monthArcaPeriod(new Date(now), monthsAgo)).toEqual({ from, to });
  });
});

describe('addMonthsToArcaPeriod', () => {
  it.each([
    ['un mes entero', '20270101', '20270131', 1, '20270201', '20270228'],
    ['febrero entero pasa a marzo entero', '20270201', '20270228', 1, '20270301', '20270331'],
    ['un bimestre entero', '20270101', '20270228', 2, '20270301', '20270430'],
    ['a caballo de dos meses', '20261216', '20270115', 1, '20270116', '20270215'],
    ['media quincena no se agranda', '20270215', '20270228', 1, '20270315', '20270328'],
    ['un solo día', '20270131', '20270131', 1, '20270228', '20270228'],
  ])('%s', (_name, from, to, months, nextFrom, nextTo) => {
    expect(addMonthsToArcaPeriod({ from, to }, months)).toEqual({ from: nextFrom, to: nextTo });
  });
});
