import Big from 'big.js';

import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { amountReason, EXCHANGE_RATE_DECIMALS, tooManyDecimalsReason } from '../../lib/numbers/argentine-amount';

/*
 * Los ítems de un comprobante, iguales en A, B, C y E: `--item`, `items` de `--cargar` y lo que suman. Lo que pide ARCA
 * de los de la E está en `export.items`; las reglas de los de A, B y C, en `billing.items`.
 */

export interface VoucherItemInput {
  readonly code?: string;
  readonly description: string;
  readonly quantity: number;
  /** En la E, el código de ARCA o el nombre de la tabla de unidades ("unidades", "kilogramos"); en las demás, un texto. */
  readonly unit?: number | string;
  readonly unitPrice: number;
}

/** El importe de un renglon: cantidad x precio, redondeado a dos decimales. */
export function itemAmount(item: Pick<VoucherItemInput, 'quantity' | 'unitPrice'>): Big {
  return new Big(item.quantity).times(item.unitPrice).round(2, Big.roundHalfUp);
}

/** La suma, con cada renglon redondeado a dos decimales. */
export function sumItems(items: ReadonlyArray<Pick<VoucherItemInput, 'quantity' | 'unitPrice'>>): Big {
  return items.reduce((sum, item) => sum.plus(itemAmount(item)), new Big(0));
}

/** La descripción, la cantidad (hasta seis decimales, como en `--item`) y los decimales del precio. */
export function assertItemValues(item: VoucherItemInput, priceDecimals: number): void {
  if (!item.description.trim()) {
    throw new InputValidationError('Cada ítem necesita una descripción.');
  }

  const quantityReason = amountReason(item.quantity, EXCHANGE_RATE_DECIMALS);

  if (quantityReason) {
    throw new InputValidationError(describeInvalidInput(`La cantidad del ítem "${item.description}"`, quantityReason));
  }

  if (!Number.isFinite(item.unitPrice)) {
    throw new InputValidationError(`El precio del ítem "${item.description}" no es válido.`);
  }

  const priceReason = tooManyDecimalsReason(item.unitPrice, priceDecimals);

  if (priceReason) {
    throw new InputValidationError(describeInvalidInput(`El precio del ítem "${item.description}"`, priceReason));
  }
}

/** El aviso de una descripción escrita junto con ítems. `fromFile`: qué vino del JSON de `--cargar`, para nombrar su clave. */
export function itemsDescriptionWarning(fromFile: { readonly description: boolean; readonly items: boolean }): string {
  if (!fromFile.description && !fromFile.items) {
    return '`--descripcion` se usa solo cuando no hay `--item`: el detalle del comprobante sale de los items.';
  }

  const description = fromFile.description ? 'La clave "descripcion" del JSON de `--cargar`' : '`--descripcion`';
  const items = fromFile.items ? '"items"' : '`--item`';

  return `${description} se usa solo cuando no hay ${items}: el detalle del comprobante sale de los ítems.`;
}
