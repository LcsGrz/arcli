import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { InputValidationError } from '../../../lib/errors/app-error';
import { changePrice, type ItemPricesRequest, planItemPrices } from '../item-prices';
import type { StoredItem } from '../item-store';

import { storedItem } from './items.fixtures';

/*
 * Aumentar y reducir. Las propiedades comparan contra la misma cuenta hecha en centavos y centésimos de porcentaje con
 * enteros (`BigInt`), que no pierde decimales.
 */

/** Hasta 100 millones, en centavos. */
const cents = fc.integer({ max: 10_000_000_000, min: 0 });
/** De 0,01 % a 500 %, en centésimos; reducir, hasta 99,99 %. */
const increase = fc.integer({ max: 50_000, min: 1 });
const reduction = fc.integer({ max: 9_999, min: 1 }).map((hundredths) => -hundredths);
const percentages = fc.oneof(increase, reduction);
/** De 1 centavo a 10.000 pesos, en centavos. */
const steps = fc.oneof(
  fc.constantFrom(1, 50, 100, 1_000, 5_000, 10_000, 100_000),
  fc.integer({ max: 1_000_000, min: 1 }),
);

const toCents = (amount: number) => BigInt(Math.round(amount * 100));

/** El precio exacto por 10.000: precio en centavos por (100 % + el cambio) en centésimos de porcentaje. */
const exact = (price: number, percentage: number) => BigInt(price) * BigInt(10_000 + percentage);

describe('changePrice: propiedades', () => {
  it('da el múltiplo más cercano del redondeo, y la mitad va para arriba', () => {
    void fc.assert(
      fc.property(cents, percentages, steps, (price, percentage, step) => {
        const result = toCents(changePrice(price / 100, percentage / 100, step / 100));
        const stepTenThousands = BigInt(step) * 10_000n;
        const nearest = ((2n * exact(price, percentage) + stepTenThousands) / (2n * stepTenThousands)) * BigInt(step);

        expect(result).toBe(nearest);
        expect(result % BigInt(step)).toBe(0n);
      }),
      { numRuns: 1_000 },
    );
  });

  it('sin redondeo, queda a menos de medio centavo de la cuenta exacta', () => {
    void fc.assert(
      fc.property(cents, percentages, (price, percentage) => {
        const difference = toCents(changePrice(price / 100, percentage / 100)) * 10_000n - exact(price, percentage);

        expect(difference > -5_000n && difference <= 5_000n).toBe(true);
      }),
    );
  });

  it('sin redondeo, aumentar nunca baja y reducir nunca sube', () => {
    void fc.assert(
      fc.property(cents, percentages, (price, percentage) => {
        const result = changePrice(price / 100, percentage / 100);

        expect(percentage > 0 ? result >= price / 100 : result <= price / 100).toBe(true);
      }),
    );
  });

  it('un precio mayor no queda por debajo de uno menor', () => {
    void fc.assert(
      fc.property(cents, cents, percentages, steps, (one, other, percentage, step) => {
        const change = (price: number) => changePrice(price / 100, percentage / 100, step / 100);

        expect(change(Math.max(one, other))).toBeGreaterThanOrEqual(change(Math.min(one, other)));
      }),
    );
  });
});

describe('changePrice: casos', () => {
  it.each([
    ['8,3 % de 15.000 a 100', 15000, 8.3, 100, 16200],
    ['8,3 % de 15.000, al centavo', 15000, 8.3, undefined, 16245],
    ['10 % de 1,10, sin error de coma flotante', 1.1, 10, undefined, 1.21],
    ['la mitad va para arriba', 1000, 5, 100, 1100],
    ['reducir, y la mitad también para arriba', 1000, -5, 100, 1000],
    ['reducir 10 %', 4500.5, -10, undefined, 4050.45],
    ['un paso con centavos', 100, 3, 0.5, 103],
    ['el 0 sigue en 0', 0, 10, 100, 0],
  ])('%s', (_name, price, percentage, rounding, expected) => {
    expect(changePrice(price, percentage, rounding)).toBe(expected);
  });
});

const remera = storedItem({ alias: 'remera' });
const yerba = storedItem({ descripcion: 'Yerba suelta', precio: 4500.5, unidad: 'kg' });
const consultoria = storedItem({ alias: 'consultoria', descripcion: 'Hora de consultoría', moneda: 'DOL', precio: 60 });
const items = [remera, yerba, consultoria];

const plan = (request: Partial<ItemPricesRequest> = {}, saved: readonly StoredItem[] = items) =>
  planItemPrices(saved, { direction: 'aumentar', percentage: '10', refs: [], ...request });

const prices = (request?: Partial<ItemPricesRequest>) =>
  plan(request).changes.map(({ item, newPrice }) => [item.descripcion, newPrice]);

describe('planItemPrices: cuáles cambian', () => {
  it('sin nombrar ninguno, los que están en pesos; los de otra moneda se cuentan aparte', () => {
    expect(prices()).toEqual([
      ['Remera lisa', 16500],
      ['Yerba suelta', 4950.55],
    ]);
    expect(plan().otherCurrencies).toEqual([{ count: 1, currency: 'USD' }]);
  });

  it.each(['USD', 'dol'])('con --moneda %s, solo los de esa moneda', (currency) => {
    expect(prices({ currency })).toEqual([['Hora de consultoría', 66]]);
    expect(plan({ currency }).otherCurrencies).toEqual([{ count: 2, currency: 'ARS' }]);
  });

  it('nombrados, esos y en ese orden, sin importar la moneda; uno repetido cambia una vez', () => {
    expect(prices({ refs: ['consultoria', 'YERBA SUELTA', 'Hora de consultoria'] })).toEqual([
      ['Hora de consultoría', 66],
      ['Yerba suelta', 4950.55],
    ]);
    expect(plan({ refs: ['remera'] }).otherCurrencies).toEqual([]);
  });

  it('reducir, con coma y con redondeo', () => {
    expect(prices({ direction: 'reducir', percentage: '8,3', rounding: '100' })).toEqual([
      ['Remera lisa', 13800],
      ['Yerba suelta', 4100],
    ]);
    expect(plan({ percentage: '8,3%', rounding: '100' })).toMatchObject({ percentage: 8.3, rounding: 100 });
  });
});

describe('planItemPrices: lo que no se puede', () => {
  const failure = (request: Partial<ItemPricesRequest>, saved?: readonly StoredItem[]) => {
    try {
      plan(request, saved);
    } catch (error) {
      expect(error).toBeInstanceOf(InputValidationError);

      return (error as InputValidationError).message;
    }

    throw new Error('no hubo error');
  };

  it.each(['0', '-5', '8,333', 'diez', ''])('el porcentaje "%s"', (percentage) => {
    expect(failure({ percentage })).toMatch(/^El porcentaje/);
  });

  it.each(['100', '100,01', '250'])('reducir %s %%; aumentarlo sí se puede', (percentage) => {
    expect(failure({ direction: 'reducir', percentage })).toContain('tiene que ser menor a 100');
    expect(() => plan({ percentage })).not.toThrow();
  });

  it.each(['0', '-100', '0,001'])('--redondear %s', (rounding) => {
    expect(failure({ rounding })).toContain('`--redondear`');
  });

  it('un precio que queda en 0 corta todo y dice cuál', () => {
    expect(failure({ direction: 'reducir', rounding: '10.000' })).toBe(
      'Quedaría en 0 "Yerba suelta": no se cambió ningún precio.',
    );
    expect(failure({ direction: 'reducir', percentage: '90', rounding: '10.000' })).toBe(
      'Quedarían en 0 "Remera lisa" y "Yerba suelta": no se cambió ningún precio.',
    );
  });

  it('uno que ya estaba en 0 no corta', () => {
    expect(plan({}, [remera, storedItem({ descripcion: 'Muestra', precio: 0 })]).changes).toHaveLength(2);
  });

  it('si no cambia ninguno, o pasa del tope de ARCA, lo dice', () => {
    expect(failure({ percentage: '1', refs: ['remera'], rounding: '1.000' })).toContain('no cambia ningún precio');
    expect(failure({ percentage: '50' }, [storedItem({ precio: 9_000_000_000_000 })])).toContain('demasiado alto');
  });

  it('--moneda junto con nombres, sin ítems, sin ninguno de esa moneda o con uno que no está', () => {
    expect(failure({ currency: 'USD', refs: ['remera'] })).toContain('`--moneda`');
    expect(failure({}, [])).toBe('Todavía no guardaste ítems.');
    expect(failure({ currency: 'EUR' })).toBe('No hay ítems guardados en EUR.');
    expect(() => plan({ refs: ['remera', 'gorra'] })).toThrow(expect.objectContaining({ code: 'ITEM_NOT_FOUND' }));
  });
});
