import Big from 'big.js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { BILLING_IVA_RATES, ivaRateFactor } from '../../billing/arca-codes';
import type { BillingIvaRate } from '../../billing/billing.schemas';
import { inferIvaRate } from '../voucher-history';

/**
 * La deducción anterior, en punto flotante: queda como referencia para que las facturas que ya se reconocían sigan
 * dando la misma alícuota.
 */
function floatInferIvaRate(netAmount: number, ivaAmount: number): BillingIvaRate | undefined {
  const toCents = (amount: number) => Math.round(amount * 100 + Number.EPSILON);

  if (netAmount <= 0) {
    return undefined;
  }

  const ratio = ivaAmount / netAmount;
  const factor = (rate: BillingIvaRate) => Number(ivaRateFactor(rate));
  const matches = BILLING_IVA_RATES.filter((rate) => toCents(netAmount * factor(rate)) === toCents(ivaAmount));

  return matches.reduce<BillingIvaRate | undefined>(
    (best, candidate) =>
      !best || Math.abs(factor(candidate) - ratio) < Math.abs(factor(best) - ratio) ? candidate : best,
    undefined,
  );
}

/** Algún producto neto × tasa cae justo en el medio centavo: ahí la deducción anterior podía fallar. */
const touchesHalfCent = (netCents: number) =>
  BILLING_IVA_RATES.some((rate) => new Big(netCents).times(ivaRateFactor(rate)).mod(1).eq(0.5));

const netCents = fc.integer({ max: 1_000_000_000, min: 1 });
/** El IVA en centavos: el de una tasa de la tabla (redondeado para arriba o abajo) o cualquier otro. */
const voucher = netCents.chain((net) =>
  fc.tuple(
    fc.constant(net),
    fc.oneof(
      fc
        .tuple(fc.constantFrom(...BILLING_IVA_RATES), fc.constantFrom(Big.roundDown, Big.roundUp, Big.roundHalfUp))
        .map(([rate, mode]) => new Big(net).times(ivaRateFactor(rate)).round(0, mode).toNumber()),
      fc.integer({ max: Math.ceil(net * 0.3), min: 0 }),
    ),
  ),
);

describe('inferIvaRate (propiedades)', () => {
  it('fuera de los medios centavos da la misma alícuota que la deducción en punto flotante', () => {
    fc.assert(
      fc.property(voucher, ([net, iva]) => {
        fc.pre(!touchesHalfCent(net));

        expect(inferIvaRate(net / 100, iva / 100)).toBe(floatInferIvaRate(net / 100, iva / 100));
      }),
      { numRuns: 2000, seed: 20261213 },
    );
  });

  // Tests primero: hoy el IVA redondeado para abajo en el medio centavo no se reconoce.
  it.fails('reconoce el IVA redondeado para arriba o para abajo en el medio centavo', () => {
    fc.assert(
      fc.property(netCents, fc.constantFrom(...BILLING_IVA_RATES), fc.boolean(), (net, rate, up) => {
        const exact = new Big(net).times(ivaRateFactor(rate));

        fc.pre(exact.mod(1).eq(0.5));

        const iva = exact.round(0, up ? Big.roundUp : Big.roundDown).toNumber();
        const inferred = inferIvaRate(net / 100, iva / 100);

        // Con netos chicos puede coincidir otra tasa más cercana a la proporción; nunca queda sin deducir.
        expect(inferred).toBeDefined();
        expect(
          new Big(net)
            .times(ivaRateFactor(inferred ?? '0'))
            .minus(iva)
            .abs()
            .lte(0.5),
        ).toBe(true);
      }),
      { numRuns: 500, seed: 20261214 },
    );
  });
});
