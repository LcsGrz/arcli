import { joinWithAnd } from '../../lib/text/join-with-and';
import { resolveIvaRateLabel } from '../billing/billing.amounts';
import { billingVoucherDefaults } from '../billing/billing.defaults';
import { sumIvaRateAmounts, taxedTotalOf } from '../billing/billing.rules';
import type { BillingCommandInput } from '../billing/billing.schemas';
import { ivaRateId } from '../catalog/arca-codes';
import { formatMoneyLabel } from '../catalog/labels';
import { type BillingIvaRate, DEFAULT_IVA_RATE } from '../catalog/voucher-values';
import type { ArcliConfig } from '../config/config.schemas';

import { AMOUNT_CURRENCY_FIELD } from './steps/amount';
import type { WizardFinalize } from './wizard';

type IvaRateConfig = Pick<ArcliConfig, 'alicuotaPorDefecto'>;

/**
 * La alicuota que va si no se elige otra, como el CLI sin `--alicuota`: la deducida del comprobante original (al
 * repetirlo o en una nota sobre el), si hay; si no, la de la config o 21%.
 */
export function defaultIvaRate(config: IvaRateConfig, deduced?: BillingIvaRate): BillingIvaRate {
  return deduced ?? billingVoucherDefaults(config).defaultIvaRate ?? DEFAULT_IVA_RATE;
}

/**
 * La alicuota para la entrada del CLI. 21% sin alicuota configurada es el default del CLI y no se escribe; con una en
 * la config, va explicita para que el comando equivalente no tome la de la config.
 */
export function explicitIvaRate(
  ivaRate: BillingIvaRate | undefined,
  config: IvaRateConfig,
): BillingIvaRate | undefined {
  return ivaRate === DEFAULT_IVA_RATE && !billingVoucherDefaults(config).defaultIvaRate ? undefined : ivaRate;
}

/** Lo que va a cada alicuota, IVA incluido: como `--alicuota TASA:MONTO` repetido (`ivaRateAmounts` de la entrada). */
export type IvaRateAmounts = NonNullable<BillingCommandInput['ivaRateAmounts']>;

/** "Varias alícuotas" en la lista de "Alícuota de IVA:": cada una con su monto. */
export const SEVERAL_IVA_RATES = 'varias';

/** Lo que se responde en "Alícuota de IVA:": una tasa o varias. */
export type IvaRateAnswer = BillingIvaRate | typeof SEVERAL_IVA_RATES;

/** La alicuota como se muestra: "21%", "10,5%". */
export function ivaRateLabel(rate: BillingIvaRate): string {
  return resolveIvaRateLabel(ivaRateId(rate)) ?? `${rate}%`;
}

/** "$ 1.210 al 21%, $ 552,50 al 10,5% y $ 127 al 27%", en la moneda del comprobante. */
export function describeIvaRateAmounts(rateAmounts: IvaRateAmounts, currencyCode?: string): string {
  return joinWithAnd(
    rateAmounts.map(({ amount, rate }) => `${formatMoneyLabel(amount, currencyCode)} al ${ivaRateLabel(rate)}`),
  );
}

/**
 * Lo que falta repartir entre las alicuotas: lo gravado del total (sin exento ni no gravado) menos lo ya cargado, si es
 * mas que cero. Con el total todavia sin responder, no hay.
 */
export function remainingIvaRateAmount(
  input: Pick<BillingCommandInput, 'exemptAmount' | 'untaxedAmount'> & { readonly totalAmount?: number },
  loaded: ReadonlyArray<{ readonly amount: number }>,
): number | undefined {
  if (input.totalAmount === undefined) {
    return undefined;
  }

  const remaining = taxedTotalOf({ ...input, totalAmount: input.totalAmount }).minus(sumIvaRateAmounts(loaded));

  return remaining.gt(0) ? remaining.toNumber() : undefined;
}

/**
 * El monto total que cierra con las alicuotas cargadas: su suma mas el exento y el no gravado. `undefined` si ya cierra
 * (o no hay nada gravado, como en `IVA_RATE_AMOUNTS_MATCH_TOTAL_RULE`) o si todavia no hay total: no hay nada que
 * actualizar.
 */
export function totalMatchingIvaRateAmounts(
  input: Pick<BillingCommandInput, 'exemptAmount' | 'untaxedAmount'> & { readonly totalAmount?: number },
  loaded: IvaRateAmounts,
): number | undefined {
  if (input.totalAmount === undefined || loaded.length === 0) {
    return undefined;
  }

  const taxedTotal = taxedTotalOf({ ...input, totalAmount: input.totalAmount });
  const sum = sumIvaRateAmounts(loaded);

  return taxedTotal.eq(0) || sum.eq(taxedTotal)
    ? undefined
    : sum
        .plus(input.exemptAmount ?? 0)
        .plus(input.untaxedAmount ?? 0)
        .toNumber();
}

/** Lo que `totalProposal` necesita saber del estado: la marca de "Usar como monto total" y lo que entra en la cuenta. */
export interface TotalProposalSource {
  readonly mark: number | undefined;
  readonly currency: string | undefined;
  /** Las reglas del monto (el tope de la nota o del consumidor final, entre otras) con el total propuesto. */
  readonly validate: (total: number) => string | true;
  readonly input: Pick<BillingCommandInput, 'exemptAmount' | 'untaxedAmount' | 'ivaRateAmounts'> & {
    readonly totalAmount?: number;
  };
}

/**
 * Cumple "Usar $ X como monto total" de las alicuotas: antes de las reglas, si hay una marca nueva, `finalize` vuelve al
 * monto con la suma propuesta (con el exento y el no gravado ya contados). Cada marca se atiende una sola vez: si
 * despues se escribe otro monto no se vuelve a proponer.
 */
export function totalProposal<S>(
  source: (state: S) => TotalProposalSource,
  inner: WizardFinalize<S>,
): WizardFinalize<S> {
  const delivered = new Set<number>();
  const fieldsOf = (failed: ReturnType<WizardFinalize<S>>) => (failed ? [failed.field].flat() : []);

  return (state) => {
    const { mark, currency, input, validate } = source(state);

    if (mark === undefined || delivered.has(mark)) {
      return inner(state);
    }

    delivered.add(mark);

    const total = totalMatchingIvaRateAmounts(input, input.ivaRateAmounts ?? []);
    const failed = inner(state);

    if (total === undefined) {
      return failed;
    }

    const propose = { totalAmount: total } as unknown as Partial<S>;

    // Si cambió la moneda, el monto se vuelve a preguntar igual: la propuesta va en esa misma vuelta, una sola vez.
    if (fieldsOf(failed).includes(AMOUNT_CURRENCY_FIELD)) {
      return failed ? { ...failed, propose } : failed;
    }

    // Si la suma con el exento y el no gravado ya rompe una regla del monto (el tope de la nota, por ejemplo), no se
    // propone: corren las reglas con lo escrito y su aviso de siempre.
    if (validate(total) !== true) {
      return failed;
    }

    const parts = [
      'las alícuotas',
      ...(input.exemptAmount ? ['el exento'] : []),
      ...(input.untaxedAmount ? ['el no gravado'] : []),
    ];

    return {
      field: 'totalAmount',
      message: `Usá ${formatMoneyLabel(total, currency)} como monto total: cierra con ${joinWithAnd(parts)}.`,
      propose,
    };
  };
}
