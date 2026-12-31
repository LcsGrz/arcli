import { InputValidationError } from '../../lib/errors/app-error';
import { AMOUNT_DECIMALS } from '../../lib/numbers/argentine-amount';
import { DEFAULT_EXPORT_UNIT_CODE } from '../catalog/export-values';
import { DEFAULT_UNIT } from '../catalog/units';
import { assertItemValues, sumItems, type VoucherItemInput } from '../vouchers/voucher-item';

import { PDF_DESCRIPTION_MAX } from './pdf-description';

/*
 * Los ítems de A, B, C, FCE y recibos: los renglones del PDF. WSFEv1 no los recibe: a ARCA va el total, que es su suma.
 * Las reglas de acá son propias (no hay un manual que las pida); lo que comparten con la E está en `voucher-item`.
 */

/** "ENV-1 - Envío": la tabla del PDF de A, B y C no tiene columna para el código. */
export const billingItemText = ({ code, description }: BillingItem): string =>
  code ? `${code} - ${description}` : description;

/** Un ítem ya validado. Sin `unit`, son unidades. */
export interface BillingItem extends VoucherItemInput {
  readonly unit?: string;
}

/** El código y la unidad van en una línea del PDF, así que son cortos. */
const MAX_SHORT_TEXT_LENGTH = 50;

function assertLength(value: string | undefined, label: string, max: number): void {
  if (value !== undefined && value.length > max) {
    throw new InputValidationError(`${label} puede tener hasta ${max} caracteres y tiene ${value.length}.`);
  }
}

/**
 * La unidad es un texto para el PDF. El 7 ("unidades" en la tabla de la E) es la de `--item` si no se escribe, y
 * "unidad" es lo mismo: el PDF dice "unidad" o "unidades" según la cantidad.
 */
function unitText({ description, unit }: VoucherItemInput): string | undefined {
  const text = String(unit ?? '').trim();

  if (text === '' || text.toLowerCase() === DEFAULT_UNIT || Number(text) === DEFAULT_EXPORT_UNIT_CODE) {
    return undefined;
  }

  if (/^\d+$/.test(text)) {
    throw new InputValidationError(
      `La unidad ${text} del ítem "${description.trim()}" no es válida: escribí su nombre, por ejemplo "kg" u "horas". Los códigos de unidad de ARCA son solo de la factura E.`,
    );
  }

  assertLength(text, `La unidad del ítem "${description.trim()}"`, MAX_SHORT_TEXT_LENGTH);

  return text;
}

/** Un ítem validado, con el precio con dos decimales como `--monto`: es el que muestra el PDF. */
export function parseBillingItem(item: VoucherItemInput): BillingItem {
  assertItemValues(item, AMOUNT_DECIMALS);

  const code = item.code?.trim() || undefined;
  const description = item.description.trim();

  if (item.unitPrice < 0) {
    throw new InputValidationError(
      `El precio del ítem "${description}" no puede ser negativo. Un descuento va restado en el precio.`,
    );
  }

  assertLength(description, 'La descripción de un ítem', PDF_DESCRIPTION_MAX);
  assertLength(code, `El código del ítem "${description}"`, MAX_SHORT_TEXT_LENGTH);

  const unit = unitText(item);

  // De `--cargar`, el asistente o la IA puede llegar, y el comando que repite el comprobante no lo podría escribir.
  if ([code, description, unit].some((text) => text?.includes('|'))) {
    throw new InputValidationError(
      `El ítem "${description}" no puede llevar "|" en la descripción, el código ni la unidad: separa las partes de \`--item\`.`,
    );
  }

  return {
    ...(code ? { code } : {}),
    description,
    quantity: item.quantity,
    ...(item.savedItem ? { savedItem: item.savedItem } : {}),
    unit,
    unitPrice: item.unitPrice,
  };
}

export const parseBillingItems = (inputs: readonly VoucherItemInput[]): BillingItem[] => inputs.map(parseBillingItem);

/** La descripción que va al PDF y se guarda: con ítems no hay una, va la de cada uno. */
export const usedDescription = ({
  items,
  pdfDescription,
}: {
  readonly items?: readonly BillingItem[];
  readonly pdfDescription?: string;
}): string | undefined => (items ? undefined : pdfDescription);

/** El total de un comprobante con ítems: su suma, con cada renglón redondeado al centavo. */
export function billingItemsTotal(items: readonly BillingItem[]): number {
  const total = sumItems(items).toNumber();

  if (total === 0) {
    throw new InputValidationError(
      'Los ítems suman 0 y el comprobante tiene que ir por un importe mayor a 0. Revisá cantidades y precios: cada renglón se redondea al centavo.',
    );
  }

  return total;
}
