import { type BillingItem, parseBillingItem } from '../../../modules/billing/billing.items';
import { DEFAULT_UNIT } from '../../../modules/catalog/units';
import type { VoucherKindDefinition } from '../../../modules/catalog/voucher-kind.types';
import { discriminatesIva } from '../../../modules/catalog/voucher-kind-map';
import { formatVoucherWithArticle } from '../../../modules/catalog/voucher-names';
import { amountInputText, parseAmountInput, parseExchangeRateInput } from '../../../modules/interactive/amount-input';
import {
  BILLING_UNIT_CHOICES,
  billingItemDescriptionProblem,
  billingItemPriceLabel,
  billingItemPriceProblem,
  billingItemQuantityProblem,
  billingItemsProblem,
  billingItemUnitProblem,
  describeBillingItem,
} from '../../../modules/interactive/billing-items';
import { FIRST_EXPORT_ITEM_DEFAULTS } from '../../../modules/interactive/export-items';
import { amountQuestion } from '../../../modules/interactive/steps/amount';
import { BACK, type Back } from '../../../modules/interactive/wizard';
import { sumItems } from '../../../modules/vouchers/voucher-item';
import { chooseOrTypeStep } from '../prompts';
import type { AssistantItems } from '../saved-items';

import { askDescription, askTextPart, type ItemPartQuestion, type ItemsKit } from './items-kit';

export const billingItemsSum = (items: readonly BillingItem[]): number => sumItems(items).toNumber();

/** La unidad escrita o la del ítem que se modifica: en A, B y C es un texto. */
const unitTyped = (unit: number | string | undefined): string | undefined =>
  unit === undefined ? undefined : String(unit);

/** La pregunta de la unidad: una de las comunes u otra escrita. Con Enter, `previous` o "unidad". */
export function askItemUnit(
  previous: string | undefined,
  validate: (unit: string) => string | true,
): Promise<Back | string> {
  return chooseOrTypeStep<string>('Unidad:', BILLING_UNIT_CHOICES, {
    help: 'Elegí una o escribí otra, por ejemplo "sesión".',
    parse: (text) => text,
    previous,
    validate,
  });
}

/** La unidad de un ítem del comprobante. Enter deja la que tenía el ítem o "unidad". */
async function askUnit({ typed }: ItemPartQuestion): Promise<Back | true> {
  const unit = await askItemUnit(unitTyped(typed.unit), billingItemUnitProblem(typed.description ?? ''));

  if (unit === BACK) {
    return BACK;
  }

  typed.unit = unit;

  return true;
}

/**
 * Los ítems de A, B, C, FCE y recibos: descripción, cantidad, unidad y precio. El código no se pregunta; el de un ítem
 * copiado o de un archivo se conserva. En la A y la B el precio va con IVA, como el monto.
 */
export function billingItemsKit({
  currency,
  saved,
  validateTotal,
  voucherKind,
}: {
  readonly currency: string;
  readonly saved?: AssistantItems;
  readonly validateTotal: (total: number) => string | true;
  readonly voucherKind: VoucherKindDefinition;
}): ItemsKit<BillingItem> {
  const withIva = discriminatesIva(voucherKind.letter) ? ' con IVA' : '';

  return {
    amountChoice: true,
    build: (typed, start) =>
      parseBillingItem({
        code: start?.code,
        description: typed.description ?? '',
        quantity: parseExchangeRateInput(typed.quantity ?? '') ?? 0,
        unit: unitTyped(typed.unit),
        unitPrice: parseAmountInput(typed.unitPrice ?? '') ?? 0,
      }),
    currency,
    fromSaved: parseBillingItem,
    saved,
    unitKey: (item) => item.unit ?? DEFAULT_UNIT,
    unitToSave: (item) => item.unit ?? DEFAULT_UNIT,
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
      askUnit,
      ({ typed }) => {
        const label = billingItemPriceLabel({
          quantity: parseExchangeRateInput(typed.quantity ?? ''),
          unit: unitTyped(typed.unit),
        });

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
      unit: item?.unit,
      unitPrice: item ? amountInputText(item.unitPrice) : undefined,
    }),
    voucher: formatVoucherWithArticle(voucherKind),
  };
}
