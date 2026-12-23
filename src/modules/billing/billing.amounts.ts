import Big from 'big.js';

import { InputValidationError } from '../../lib/errors/app-error';
import { formatArgentinePercentage } from '../../lib/numbers/argentine-amount';
import { assertRules } from '../../lib/rules/rules';
import { ivaRateFactor, ivaRateFromId, ivaRateId } from '../catalog/arca-codes';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { discriminatesIva } from '../catalog/voucher-kind-map';
import { formatVoucherSubject } from '../catalog/voucher-names';
import { type BillingIvaRate, DEFAULT_IVA_RATE } from '../catalog/voucher-values';

import { EXEMPT_UNTAXED_WITHIN_TOTAL_RULE, IVA_RATE_AMOUNTS_MATCH_TOTAL_RULE } from './billing.rules';
import type { BillingCommandInput } from './billing.schemas';
import type { VoucherRequestIva } from './voucher-request';

export interface TaxAmounts {
  readonly exemptAmount: number;
  readonly iva?: VoucherRequestIva[];
  readonly ivaAmount: number;
  readonly netAmount: number;
  readonly untaxedAmount: number;
}

type TaxAmountsInput = Pick<
  BillingCommandInput,
  'exemptAmount' | 'ivaRate' | 'ivaRateAmounts' | 'totalAmount' | 'untaxedAmount'
>;

export function resolveIvaRateLabel(aliquotId: number): string | undefined {
  const rate = ivaRateFromId(aliquotId);

  return rate ? formatArgentinePercentage(rate) : undefined;
}

function validateLetterCAmounts(input: TaxAmountsInput, voucherKind: VoucherKindDefinition): void {
  const flags = [
    input.ivaRate || input.ivaRateAmounts ? '--alicuota' : undefined,
    input.exemptAmount ? '--exento' : undefined,
    input.untaxedAmount ? '--nogravado' : undefined,
  ].filter((flag): flag is string => Boolean(flag));

  if (flags.length > 0) {
    throw new InputValidationError(
      `${formatVoucherSubject(voucherKind)} no discrimina IVA ni importes exentos o no gravados. Sacá ${flags.map((flag) => `\`${flag}\``).join(', ')}.`,
    );
  }
}

/**
 * Reparte el total entre no gravado, exento, neto gravado e IVA.
 * ImpTotal = ImpTotConc + ImpOpEx + ImpNeto + ImpIVA (10048); la C no informa IVA (10071) ni exento o no gravado
 * (10043, 10044). Codigos de WSFEv1 v4.7.
 */
export function resolveTaxAmounts(
  input: TaxAmountsInput,
  voucherKind: VoucherKindDefinition,
  today: string,
): TaxAmounts {
  if (!discriminatesIva(voucherKind.letter)) {
    validateLetterCAmounts(input, voucherKind);

    return {
      exemptAmount: 0,
      ivaAmount: 0,
      netAmount: input.totalAmount,
      untaxedAmount: 0,
    };
  }

  // Las mismas reglas que el asistente: al preguntar el exento y el no gravado, y la suma de varias alicuotas al final.
  assertRules([EXEMPT_UNTAXED_WITHIN_TOTAL_RULE, IVA_RATE_AMOUNTS_MATCH_TOTAL_RULE], input, { today, voucherKind });

  const exemptAmount = input.exemptAmount ?? 0;
  const untaxedAmount = input.untaxedAmount ?? 0;
  const taxedTotal = new Big(input.totalAmount).minus(exemptAmount).minus(untaxedAmount);

  if (taxedTotal.eq(0)) {
    return { exemptAmount, ivaAmount: 0, netAmount: 0, untaxedAmount };
  }

  const parts = resolveTaxedParts(input, taxedTotal);
  const iva = parts.map(({ amount, rate }) => {
    const BaseImp = roundAmount(amount.div(new Big(1).plus(ivaRateFactor(rate))));

    return { BaseImp, Id: ivaRateId(rate), Importe: roundAmount(amount.minus(BaseImp)) };
  });

  // Con neto mayor a cero el array de IVA es obligatorio, incluso al 0% (10070).
  // La suma de BaseImp tiene que dar ImpNeto (10061).
  return {
    exemptAmount,
    iva,
    ivaAmount: roundAmount(iva.reduce((sum, item) => sum.plus(item.Importe), new Big(0))),
    netAmount: roundAmount(iva.reduce((sum, item) => sum.plus(item.BaseImp), new Big(0))),
    untaxedAmount,
  };
}

/**
 * Importe gravado (IVA incluido) de cada alicuota. Con una sola alicuota es todo lo gravado; con varias, los montos de
 * cada una (que suman lo gravado: `IVA_RATE_AMOUNTS_MATCH_TOTAL_RULE`), sumados por tasa.
 */
function resolveTaxedParts(
  input: TaxAmountsInput,
  taxedTotal: Big,
): Array<{ readonly amount: Big; readonly rate: BillingIvaRate }> {
  if (!input.ivaRateAmounts?.length) {
    return [{ amount: taxedTotal, rate: input.ivaRate ?? DEFAULT_IVA_RATE }];
  }

  const byRate = new Map<BillingIvaRate, Big>();

  for (const { amount, rate } of input.ivaRateAmounts) {
    byRate.set(rate, (byRate.get(rate) ?? new Big(0)).plus(amount));
  }

  return [...byRate.entries()].map(([rate, amount]) => ({ amount, rate }));
}

export function roundAmount(value: Big): number {
  return value.round(2, Big.roundHalfUp).toNumber();
}

/** ImpTotal: la suma exacta de sus partes (10048), sin errores de coma flotante. */
export function sumTaxAmounts(amounts: TaxAmounts): number {
  return roundAmount(
    new Big(amounts.untaxedAmount).plus(amounts.exemptAmount).plus(amounts.netAmount).plus(amounts.ivaAmount),
  );
}
