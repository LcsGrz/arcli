import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { centsInPesos, partsInPesos } from '../pesos';

/*
 * La conversión a pesos contra la cuenta con enteros (BigInt): centavos × cotización en millonésimas, redondeado al
 * centavo con el medio para arriba.
 */

const cents = fc.integer({ max: 1_000_000_000, min: 0 });

/** Una cotización en millonésimas, de 0,000001 a 9999,999999; con `decimals` 2, las últimas cuatro cifras en 0. */
const rateMicros = (decimals: 2 | 6) =>
  fc
    .integer({ max: Math.floor(9_999_999_999 / 10 ** (6 - decimals)), min: 1 })
    .map((value) => value * 10 ** (6 - decimals));

/** La cotización como la guarda ARCLI: texto con 6 decimales. */
const rateText = (micros: number) => `${Math.trunc(micros / 1_000_000)}.${String(micros % 1_000_000).padStart(6, '0')}`;

const exactMicros = (amount: number, micros: number) => BigInt(amount) * BigInt(micros);
const halfUp = (value: bigint) => Number((value + 500_000n) / 1_000_000n);

const parts = fc.record({ neto: cents, iva: cents, exento: cents, noGravado: cents });

/** Cada parte en pesos es su conversión exacta para abajo o para arriba: una en 0 queda en 0. */
function expectFloorOrCeil(amounts: Record<string, number>, result: Record<string, number>, micros: number) {
  for (const [key, amount] of Object.entries(amounts)) {
    const exact = exactMicros(amount, micros);
    const floor = Number(exact / 1_000_000n);
    const ceil = exact % 1_000_000n === 0n ? floor : floor + 1;

    expect([floor, ceil]).toContain(result[key]);
  }
}

describe.each([2, 6] as const)('a pesos con cotizaciones de %i decimales', (decimals) => {
  it('centsInPesos es la cuenta con enteros, también justo en medio centavo', async () => {
    await fc.assert(
      fc.property(cents, rateMicros(decimals), (amount, micros) => {
        expect(centsInPesos(amount, rateText(micros))).toBe(halfUp(exactMicros(amount, micros)));
      }),
      { numRuns: 1000 },
    );
  });

  it('partsInPesos suma el total, cada parte queda a menos de un centavo de su conversión y una en 0 queda en 0', async () => {
    await fc.assert(
      fc.property(parts, rateMicros(decimals), (amounts, micros) => {
        const result = partsInPesos(amounts, rateText(micros));
        const sum = Object.values(amounts).reduce((total, amount) => total + amount, 0);

        expect(Object.values(result).reduce((total, value) => total + value, 0)).toBe(halfUp(exactMicros(sum, micros)));
        expectFloorOrCeil(amounts, result, micros);
      }),
      { numRuns: 1000 },
    );
  });

  it('con el total y una parte (el IVA) redondeados aparte, las demás suman lo que queda sin pasarse un centavo', async () => {
    await fc.assert(
      fc.property(parts, rateMicros(decimals), (amounts, micros) => {
        const { iva, ...rest } = amounts;
        const sum = Object.values(amounts).reduce((total, amount) => total + amount, 0);
        const target = halfUp(exactMicros(sum, micros)) - halfUp(exactMicros(iva, micros));
        const result = partsInPesos(rest, rateText(micros), target);

        expect(Object.values(result).reduce((total, value) => total + value, 0)).toBe(target);
        expectFloorOrCeil(rest, result, micros);
      }),
      { numRuns: 1000 },
    );
  });

  it('si redondear cada parte por su lado ya da el total, partsInPesos da eso mismo', async () => {
    await fc.assert(
      fc.property(parts, rateMicros(decimals), (amounts, micros) => {
        const result = partsInPesos(amounts, rateText(micros));
        const each = Object.fromEntries(
          Object.entries(amounts).map(([key, amount]) => [key, halfUp(exactMicros(amount, micros))]),
        );
        const sum = Object.values(amounts).reduce((total, amount) => total + amount, 0);

        fc.pre(Object.values(each).reduce((total, value) => total + value, 0) === halfUp(exactMicros(sum, micros)));
        expect(result).toEqual(each);
      }),
      { numRuns: 1000 },
    );
  });
});
