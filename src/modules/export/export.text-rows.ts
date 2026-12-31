import { formatExchangeRate } from '../../lib/numbers/argentine-amount';
import { padStartVisible, renderKeyValueRows, resolveKeyValueLabelWidth } from '../../ui/primitives';
import { formatItemLines, itemAmountWidth, type ItemLine } from '../vouchers/voucher-item.presenter';

import { isAmountOnlyUnit } from './export.items';

/*
 * Las filas de la E que comparten la vista previa al emitir (`export.text`) y el detalle de `consultar` y del asistente
 * (`export.history.presenter`): el mismo dato se escribe igual en las dos pantallas.
 */

/** Una fila sin valor no se muestra (renderKeyValueRows). */
export type ExportTextRow = readonly [string, string | undefined];

/** `212 - ESTADOS UNIDOS`; sin el nombre de la tabla de ARCA, solo el codigo. */
export function formatExportCountryLabel(code: number, name: string | undefined): string {
  return name ? `${code} - ${name}` : String(code);
}

/** Sin incoterm (servicios, o bienes sin cargarlo), `undefined`: la fila no va. */
export function formatExportIncotermLabel(
  code: string | undefined,
  description: string | undefined,
): string | undefined {
  if (!code) {
    return undefined;
  }

  // La tabla de WSFEX trae como descripcion el mismo codigo ("FOB"): no se repite.
  return description && description.trim().toUpperCase() !== code.trim().toUpperCase()
    ? `${code} - ${description}`
    : code;
}

/** `1 - Español`; sin el nombre, solo el codigo. */
export function formatExportLanguageLabel(id: number, name: string | undefined): string {
  return name ? `${id} - ${name}` : String(id);
}

/**
 * `1 x Servicios (unidades)`: lo que WSFEX autoriza. Sin el nombre de la unidad, sin parentesis. Los renglones de solo
 * importe (97, sena o anticipo; 99, bonificacion) van a ARCA con cantidad 0 (1775): sin "0 x", solo con el importe. La
 * cantidad va con formato argentino y todos sus decimales, como en los ítems del asistente: `1.200 x`, `1,50 x`.
 */
export function formatExportItemDescription(
  quantity: number,
  description: string,
  unit: string | undefined,
  unitCode: number,
): string {
  const count = isAmountOnlyUnit(unitCode) ? '' : `${formatExchangeRate(quantity)} x `;

  return `${count}${description}${unit ? ` (${unit})` : ''}`.replace(/\s+/g, ' ');
}

/**
 * Los datos del comprobante, una linea en blanco, los items, otra linea en blanco y el importe total con lo que siga
 * (`after`, como el CAE del detalle). Los importes de los items y el total van en la columna de valores de los datos,
 * alineados a la derecha entre si. Sin items, los datos y el total sin la linea en blanco del medio.
 */
export function formatExportTicketContent(
  rows: readonly ExportTextRow[],
  items: readonly ItemLine[],
  total: readonly [string, string],
  after: readonly ExportTextRow[] = [],
): string[] {
  const [totalLabel, totalAmount] = total;
  const labelWidth = resolveKeyValueLabelWidth('ticket', [...rows, [totalLabel], ...after]);
  const amountWidth = itemAmountWidth(items, [totalAmount]);
  const options = { labelWidth, panel: 'ticket' } as const;
  const closing = renderKeyValueRows([[totalLabel, padStartVisible(totalAmount, amountWidth)], ...after], options);

  if (items.length === 0) {
    return [...renderKeyValueRows([...rows], options), ...closing];
  }

  return [
    ...renderKeyValueRows([...rows], options),
    '',
    ...formatItemLines(items, { amountWidth, labelWidth }),
    '',
    ...closing,
  ];
}
