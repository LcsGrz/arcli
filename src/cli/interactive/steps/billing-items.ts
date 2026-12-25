import { type BillingItem, parseBillingItems } from '../../../modules/billing/billing.items';
import type { VoucherKindDefinition } from '../../../modules/catalog/voucher-kind.types';
import { discriminatesIva } from '../../../modules/catalog/voucher-kind-map';
import { formatVoucherWithArticle } from '../../../modules/catalog/voucher-names';
import { amountInputText, parseAmountInput, parseExchangeRateInput } from '../../../modules/interactive/amount-input';
import {
  billingItemDescriptionProblem,
  billingItemPriceProblem,
  billingItemQuantityProblem,
  billingItemsProblem,
  describeBillingItem,
} from '../../../modules/interactive/billing-items';
import { FIRST_EXPORT_ITEM_DEFAULTS } from '../../../modules/interactive/export-items';
import { amountQuestion } from '../../../modules/interactive/steps/amount';
import { sumItems } from '../../../modules/vouchers/voucher-item';

import { askDescription, askTextPart, type ItemsKit } from './items-editor';

export const billingItemsSum = (items: readonly BillingItem[]): number => sumItems(items).toNumber();

/**
 * Los ítems de A, B, C, FCE y recibos: descripción, cantidad y precio. La unidad y el código no se preguntan; los de un
 * ítem copiado o de un archivo se conservan. En la A y la B el precio va con IVA, como el monto.
 */
export function billingItemsKit({
  currency,
  validateTotal,
  voucherKind,
}: {
  readonly currency: string;
  readonly validateTotal: (total: number) => string | true;
  readonly voucherKind: VoucherKindDefinition;
}): ItemsKit<BillingItem> {
  const withIva = discriminatesIva(voucherKind.letter) ? ' con IVA' : '';

  return {
    amountChoice: true,
    build: (typed, start) =>
      parseBillingItems([
        {
          code: start?.code,
          description: typed.description ?? '',
          quantity: parseExchangeRateInput(typed.quantity ?? '') ?? 0,
          unit: start?.unit,
          unitPrice: parseAmountInput(typed.unitPrice ?? '') ?? 0,
        },
      ])[0]!,
    currency,
    minRowsNotice:
      'Queda al menos un ítem. Para cambiarlo, modificalo con espacio; para dejar solo el monto, seguí con Enter y elegí "Escribir el monto, sin ítems".',
    describe: (item) => describeBillingItem(item, currency),
    questions: [
      (question) =>
        askDescription(question, {
          defaultValue: FIRST_EXPORT_ITEM_DEFAULTS.description,
          validate: billingItemDescriptionProblem,
        }),
      ({ mode, typed }) =>
        askTextPart('Cantidad:', 'quantity', typed, {
          defaultValue: mode === 'first' ? String(FIRST_EXPORT_ITEM_DEFAULTS.quantity) : undefined,
          validate: billingItemQuantityProblem(typed.description ?? ''),
        }),
      ({ typed }) => {
        // Con cantidad 1 el precio es el importe del renglón, como en la E.
        const label = parseExchangeRateInput(typed.quantity ?? '') === 1 ? 'Importe' : 'Precio unitario';

        return askTextPart(amountQuestion(`${label}${withIva}`, currency), 'unitPrice', typed, {
          validate: billingItemPriceProblem(typed.description ?? ''),
        });
      },
    ],
    total: billingItemsSum,
    totalProblem: (items) => {
      const problem = billingItemsProblem(items);

      return problem === true ? validateTotal(billingItemsSum(items)) : problem;
    },
    typedOf: (item) => ({
      description: item?.description,
      quantity: item ? amountInputText(item.quantity) : undefined,
      unitPrice: item ? amountInputText(item.unitPrice) : undefined,
    }),
    voucher: formatVoucherWithArticle(voucherKind),
  };
}
