import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { formatExchangeRate, parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import { type BillingItem, billingItemsTotal, billingItemText, parseBillingItem } from '../billing/billing.items';
import type { BillingCommandInput } from '../billing/billing.schemas';
import { DEFAULT_CURRENCY_CODE } from '../catalog/currency-defaults';
import { formatMoneyLabel } from '../catalog/labels';
import { COMMON_UNITS, commonUnitKeywords, DEFAULT_UNIT, findCommonUnit, unitForQuantity } from '../catalog/units';
import type { IssuedVoucher } from '../vouchers/voucher-history';
import { itemAmount, type VoucherItemInput } from '../vouchers/voucher-item';
import { savedRecordOf } from '../vouchers/voucher-lookup';
import { billingItemsOf } from '../vouchers/voucher-record-items';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import { parseExchangeRateInput } from './amount-input';
import { validateItemNumber } from './validators';

/*
 * Los ítems de A, B, C, FCE y recibos en el asistente. Las reglas y los límites son los de `billing.items`, que se
 * llaman acá sobre un ítem de prueba: no se repiten.
 */

/** El mensaje de la regla de `billing.items` que no pasa, o `true`. */
function ruleOf(check: () => unknown): string | true {
  try {
    check();

    return true;
  } catch (error) {
    if (error instanceof InputValidationError) {
      return error.message;
    }

    throw error;
  }
}

/** Lo que no se está preguntando va con un valor que cumple. */
function billingItemProblem(item: Partial<VoucherItemInput>): string | true {
  return ruleOf(() => parseBillingItem({ description: 'Ítem', quantity: 1, unitPrice: 1, ...item }));
}

export function billingItemDescriptionProblem(description: string): string | true {
  return billingItemProblem({ description });
}

/** La cantidad escrita, con su formato y la regla de los ítems. */
export function billingItemQuantityProblem(description: string): (value: string) => string | true {
  return (value) => {
    const format = validateItemNumber('La cantidad')(value);

    return format === true ? billingItemProblem({ description, quantity: parseExchangeRateInput(value) }) : format;
  };
}

export function billingItemUnitProblem(description: string): (value: string) => string | true {
  return (unit) => billingItemProblem({ description, unit });
}

/** Lo que el asistente ofrece como unidad: las comunes, que se buscan también por sus otras formas. */
export const BILLING_UNIT_CHOICES = COMMON_UNITS.map((unit) => ({
  keywords: commonUnitKeywords(unit),
  label: unit.singular,
  value: unit.singular,
}));

/**
 * Cómo se llama el precio de un ítem. Por unidad, "Precio unitario", o "Importe" con cantidad 1, que es el renglón;
 * por otra, "Precio por kg".
 */
export function billingItemPriceLabel({ quantity, unit }: { quantity?: number; unit?: string }): string {
  const name = unit && (findCommonUnit(unit)?.singular ?? unit);

  if (name && name !== DEFAULT_UNIT) {
    return `Precio por ${name}`;
  }

  return quantity === 1 ? 'Importe' : 'Precio unitario';
}

/** El precio escrito: un importe, y la regla de los ítems (no puede ser negativo). */
export function billingItemPriceProblem(description: string): (value: string) => string | true {
  return (value) => {
    const parsed = parseArgentineAmount(value, { allowNegative: true });

    return parsed.ok
      ? billingItemProblem({ description, unitPrice: parsed.value })
      : describeInvalidInput('El precio', parsed.reason);
  };
}

/** Si la suma de los ítems sirve como total (mayor a 0); si no, el motivo. */
export function billingItemsProblem(items: readonly BillingItem[]): string | true {
  return ruleOf(() => billingItemsTotal(items));
}

/** Como se ve un ítem: la descripción, cantidad y precio, y su total. "2 x $ 150", "3 kg x 1,5 USD". */
export function describeBillingItem(
  item: BillingItem,
  currencyCode: string,
): { readonly detail: string; readonly title: string; readonly total: string } {
  const price =
    currencyCode === DEFAULT_CURRENCY_CODE
      ? `$ ${formatExchangeRate(item.unitPrice)}`
      : `${formatExchangeRate(item.unitPrice)} ${currencyCode}`;
  const unit = item.unit && unitForQuantity(item.unit, item.quantity);
  const quantity = [formatExchangeRate(item.quantity), unit].filter(Boolean).join(' ');

  return {
    detail: `${quantity} x ${price}`,
    title: billingItemText(item),
    total: formatMoneyLabel(itemAmount(item).toNumber(), currencyCode),
  };
}

/**
 * Los ítems van todos con una sola alícuota, sin exento ni no gravado: con eso ya elegido no se ofrecen. La regla que
 * lo rechaza es la del CLI; esto solo evita ofrecer lo que no va a pasar.
 */
export function itemsFit(taxes: {
  readonly exemptAmount?: number;
  readonly ivaRateAmounts?: BillingCommandInput['ivaRateAmounts'];
  readonly untaxedAmount?: number;
}): boolean {
  return !taxes.ivaRateAmounts?.length && !taxes.exemptAmount && !taxes.untaxedAmount;
}

/** Un comprobante emitido con los ítems que ARCLI guardó (ARCA no los tiene). */
export type CopyableInvoice = IssuedVoucher & { readonly savedItems?: BillingItem[] };

/**
 * El comprobante con sus ítems guardados en esta computadora, para copiarlos en "Repetir" y en las notas. Sin guardado,
 * sin ítems o si no suman su total, va como está y se sigue con el monto.
 */
export async function completeWithSavedItems(
  invoice: IssuedVoucher,
  records: Pick<VoucherRecordStore, 'findByNumber'> | undefined,
  scope: { readonly arcaType: number; readonly pointOfSale: number },
): Promise<CopyableInvoice> {
  if (!records) {
    return invoice;
  }

  const { record } = await savedRecordOf(records, { ...scope, cae: invoice.cae, number: invoice.number });
  const items = record && billingItemsOf(record);

  return items && billingItemsProblem(items) === true && billingItemsTotal(items) === invoice.total
    ? { ...invoice, savedItems: items }
    : invoice;
}
