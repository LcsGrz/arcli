import { joinWithAnd } from '../../lib/text/join-with-and';
import { ivaRateId } from '../billing/arca-codes';
import { DEFAULT_IVA_RATE, resolveIvaRateLabel } from '../billing/billing.amounts';
import { billingVoucherDefaults } from '../billing/billing.defaults';
import { formatMoneyLabel } from '../billing/billing.labels';
import { sumIvaRateAmounts, taxedTotalOf } from '../billing/billing.rules';
import type { BillingCommandInput, BillingIvaRate } from '../billing/billing.schemas';
import type { ArcliConfig } from '../config/config.schemas';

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

/**
 * El total que cambiaron las alicuotas ("Actualizar el monto total"): el de antes y el nuevo. Se guarda junto a las
 * alicuotas, que no escriben el total del flujo: el flujo lo aplica (`totalAfterIvaRates`) mientras el total siga siendo
 * `from`; si se vuelve al monto y se escribe otro, ese gana.
 */
export interface IvaTotalUpdate {
  readonly from: number;
  readonly to: number;
}

/** El total con la actualizacion de las alicuotas, si el total del flujo es todavia el de antes de actualizarlo. */
export function totalAfterIvaRates(update: IvaTotalUpdate | undefined, total: number | undefined): number | undefined {
  return update && total === update.from ? update.to : total;
}

/** El total que tipeo quien emite, sin la actualizacion: si el del flujo ya es el nuevo, el de antes. */
export function totalBeforeIvaRates(update: IvaTotalUpdate | undefined, total: number | undefined): number | undefined {
  return update && total === update.to ? update.from : total;
}
