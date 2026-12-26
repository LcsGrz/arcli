import Big from 'big.js';

import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import {
  amountReason,
  EXCHANGE_RATE_DECIMALS,
  formatArgentineAmountInput,
  tooManyDecimalsReason,
} from '../../lib/numbers/argentine-amount';
import { DEFAULT_EXPORT_UNIT_CODE } from '../catalog/export-values';

/*
 * Los ítems de un comprobante, iguales en A, B, C y E: `--item`, `items` de `--cargar` y lo que suman. Lo que pide ARCA
 * de los de la E está en `export.items`; las reglas de los de A, B y C, en `billing.items`.
 */

/** De qué ítem guardado salió un renglón. */
interface SavedItemLink {
  readonly id: string;
  /**
   * Cómo lo nombra el comando equivalente del asistente (`@remera`). Solo si la descripción, el código y la unidad son
   * los guardados: con esto el comando repite el comprobante.
   */
  readonly commandRef?: string;
  /** Solo si va el precio guardado: su moneda, que tiene que ser la del comprobante, y cómo se nombró el ítem. */
  readonly storedPrice?: { readonly currency: string; readonly ref: string };
}

export interface VoucherItemInput {
  readonly code?: string;
  readonly description: string;
  readonly quantity: number;
  /** El ítem guardado del que salió (`--item "@remera|2"`). */
  readonly savedItem?: SavedItemLink;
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

/**
 * Un `--item` en el formato del CLI: `codigo|descripcion|cantidad|precio|unidad`, sin las partes por defecto. Con una
 * descripción que empieza con `@` va el código, aunque esté vacío: si no, sería un ítem guardado. Con `commandRef`, el
 * ítem guardado: `@remera|2` o, con otro precio, `@remera|2|18000`.
 */
export function formatItemArgument(item: VoucherItemInput): string {
  const { commandRef, storedPrice } = item.savedItem ?? {};

  if (commandRef !== undefined) {
    // Con el precio guardado no se escribe; otro va como tercera parte.
    const price = storedPrice ? [] : [formatArgentineAmountInput(item.unitPrice)];

    return [`@${commandRef}`, formatArgentineAmountInput(item.quantity), ...price].join('|');
  }

  const unit = item.unit ?? DEFAULT_EXPORT_UNIT_CODE;
  const code = item.code?.trim();
  const description = item.description.trim();
  const withCode = Boolean(code) || description.startsWith('@');
  const parts = [
    ...(withCode ? [code ?? ''] : []),
    description,
    formatArgentineAmountInput(item.quantity),
    formatArgentineAmountInput(item.unitPrice),
  ];

  // Con codigo van las cinco partes; sin codigo, la unidad solo si no es la de por defecto.
  if (withCode || unit !== DEFAULT_EXPORT_UNIT_CODE) parts.push(String(unit));

  return parts.join('|');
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
