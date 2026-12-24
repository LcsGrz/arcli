import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { amount, latin1Lines, rate, toLatin1 } from '../fixed-width';

/** Cualquier importe que entra en 13 enteros y 2 decimales, en centavos. */
const representableAmount = fc.integer({ max: 999_999_999_999_999, min: 0 });

describe('fixed-width: propiedades', () => {
  it('un importe ocupa 15 posiciones y se lee igual', async () => {
    await fc.assert(
      fc.property(representableAmount, (centavos) => {
        const written = amount(centavos);

        expect(written).toMatch(/^\d{15}$/);
        expect(Number(written)).toBe(centavos);
      }),
      { numRuns: 200 },
    );
  });

  it('un tipo de cambio con hasta 4 enteros y 6 decimales ocupa 10 posiciones y se lee igual', async () => {
    await fc.assert(
      fc.property(fc.integer({ max: 9999, min: 0 }), fc.integer({ max: 999_999, min: 0 }), (units, micros) => {
        const written = rate(`${units}.${String(micros).padStart(6, '0')}`);

        expect(written).toMatch(/^\d{10}$/);
        expect(Number(written)).toBe(units * 1_000_000 + micros);
      }),
      { numRuns: 200 },
    );
  });

  it('cualquier texto queda en Latin-1 imprimible y se puede codificar en un byte por carácter', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 60, unit: 'binary' }), (input) => {
        const { text } = toLatin1(input);

        expect(text).not.toMatch(/[^\u0020-\u007e\u00a0-\u00ff]/);
        expect(latin1Lines([text])).toHaveLength(text.length + 2);
      }),
      { numRuns: 200 },
    );
  });
});
