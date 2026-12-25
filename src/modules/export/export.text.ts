import { formatCuit } from '../../lib/identity/format-cuit';
import { formatExchangeRate } from '../../lib/numbers/argentine-amount';
import { formatVoucherText, type VoucherTextOptions } from '../billing/voucher-text';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { EXPORT_TYPES } from '../catalog/export-values';
import { formatCurrencyLabel, formatDateLabel, formatMoneyLabel, MISSING_CAE_TEXT } from '../catalog/labels';
import { emailPreviewRow } from '../email/email-outcome.presenter';
import { rawResponseOrNotice } from '../emission/emission-result';
import type { ItemLine } from '../vouchers/voucher-item.presenter';
import { formatVoucherNumber } from '../vouchers/voucher-number';

import {
  type ExportTextRow,
  formatExportCountryLabel,
  formatExportIncotermLabel,
  formatExportItemDescription,
  formatExportLanguageLabel,
  formatExportTicketContent,
} from './export.text-rows';
import type { ExportExecutionResult, ExportPermitCheckStatus } from './export.types';

export type ExportTextOptions = VoucherTextOptions;

/** Una fila sin valor no se muestra (renderKeyValueRows). */
type Rows = ExportTextRow[];

/** `invalido` no llega a la vista previa: corta antes con un error. */
const PERMIT_STATUS_LABELS: Record<ExportPermitCheckStatus, string> = {
  invalido: 'ARCA no lo reconoce',
  'sin-verificar': 'sin verificar',
  valido: 'válido en ARCA',
};

function formatCountry(result: ExportExecutionResult): string {
  return formatExportCountryLabel(result.payload.Dst_cmp, result.display.countryName);
}

function formatExportType(result: ExportExecutionResult): string {
  return `${result.payload.Tipo_expo} - ${EXPORT_TYPES[result.payload.Tipo_expo]}`;
}

/** Sin incoterm (servicios, o bienes sin cargarlo), la fila no va. */
function formatIncoterm(result: ExportExecutionResult): string | undefined {
  return formatExportIncotermLabel(result.payload.Incoterms, result.payload.Incoterms_Ds);
}

/** La E casi siempre va en moneda extranjera: el importe lleva su codigo, no el `$` de los pesos. */
function formatAmount(result: ExportExecutionResult, value: number): string {
  return formatMoneyLabel(value, result.payload.Moneda_Id);
}

function formatLanguage(result: ExportExecutionResult): string {
  return formatExportLanguageLabel(result.payload.Idioma_cbte, result.display.languageName);
}

/** Sin moneda, la fila no va. */
function formatCurrency(result: ExportExecutionResult): string | undefined {
  const { CanMisMonExt: sameCurrency, Moneda_Id: currency, Moneda_ctz: rate } = result.payload;
  const name = formatCurrencyLabel(currency);

  if (!name) {
    return undefined;
  }

  const label = currency === ARCA_LOCAL_CURRENCY_CODE ? name : `${name}, cotización ${formatExchangeRate(rate)}`;

  return sameCurrency === 'S' ? `${label} (el pago se cancela en la misma moneda)` : label;
}

function formatUnit(result: ExportExecutionResult, unitCode: number): string {
  return result.display.unitNames[unitCode] ?? String(unitCode);
}

function formatItemRows(result: ExportExecutionResult): ItemLine[] {
  return result.payload.Items.Item.map((item) => ({
    amount: formatAmount(result, item.Pro_total_item),
    description: formatExportItemDescription(
      item.Pro_qty,
      item.Pro_ds,
      formatUnit(result, item.Pro_umed),
      item.Pro_umed,
    ),
  }));
}

/** "Factura de exportación E 00003-00000012 del 05/11/2026, USD 1.500,00": lo que ajusta la nota. */
function formatAssociatedVoucher(result: ExportExecutionResult): string | undefined {
  const associated = result.payload.Cmps_asoc?.Cmp_asoc[0];
  const display = result.display.associatedVoucher;

  if (!associated) {
    return undefined;
  }

  const number = formatVoucherNumber(associated.Cbte_punto_vta, associated.Cbte_nro);

  if (!display) {
    return `Tipo ${associated.Cbte_tipo} ${number}`;
  }

  // FEXGetCMP puede no traer la fecha del asociado: sin fecha, sin " del ...".
  const date = formatDateLabel(display.date);
  const total = formatMoneyLabel(display.total, display.currencyCode);

  return `${display.displayName} ${number}${date ? ` del ${date}` : ''}, ${total}`;
}

/** El permiso con lo que contesto ARCA en la vista previa, si se consulto. */
function formatPermit(result: ExportExecutionResult, permit: string): string {
  const status = result.display.permitChecks?.find((check) => check.permit === permit)?.status;

  if (!status) {
    return permit;
  }

  // Testing contesta OK a cualquier permiso: decir "valido" ahi seria prometer algo que ARCA no miro.
  const label =
    status === 'valido' && result.environment === 'testing' ? 'OK en testing' : PERMIT_STATUS_LABELS[status];

  return `${permit} (${label})`;
}

function formatPayloadRows(result: ExportExecutionResult): Rows {
  const { payload } = result;
  const associated = formatAssociatedVoucher(result);
  const rows: Rows = [
    ...(associated ? [['Comprobante asociado', associated] as const] : []),
    ['Cliente', payload.Cliente],
    ...(payload.Cuit_pais_cliente === undefined
      ? []
      : [['CUIT del país del cliente', formatCuit(payload.Cuit_pais_cliente)] as const]),
    ['Domicilio del cliente', payload.Domicilio_cliente],
    ['País de destino', formatCountry(result)],
    ['Tipo de exportación', formatExportType(result)],
    ...(payload.Actividades
      ? [['Actividad', payload.Actividades.Actividad.map((activity) => activity.Id).join(', ')] as const]
      : []),
    ['Incoterm', formatIncoterm(result)],
    ['Idioma', formatLanguage(result)],
    ['Moneda', formatCurrency(result)],
    ['Forma de pago', payload.Forma_pago],
  ];

  if (payload.Id_impositivo) {
    // Despues del domicilio, con o sin la fila del CUIT del pais.
    rows.splice(rows.findIndex(([label]) => label === 'Domicilio del cliente') + 1, 0, [
      'ID impositivo del cliente',
      payload.Id_impositivo,
    ]);
  }

  const permits = payload.Permisos?.Permiso ?? [];

  if (permits.length > 0) {
    rows.push(['Permisos de embarque', permits.map((permit) => formatPermit(result, permit.Id_permiso)).join(', ')]);
  }

  if (payload.Obs) {
    rows.push(['Observaciones del comprobante', payload.Obs]);
  }

  if (payload.Obs_comerciales) {
    rows.push(['Observaciones comerciales', payload.Obs_comerciales]);
  }

  // Las fechas al final del bloque: abajo van los items y, al pie, el importe total (TUI-16).
  rows.push(
    ['Número', formatVoucherNumber(payload.Punto_vta, payload.Cbte_nro)],
    ['Fecha del comprobante', formatDateLabel(payload.Fecha_cbte)],
    ...(payload.Fecha_pago ? [['Fecha de pago', formatDateLabel(payload.Fecha_pago)] as const] : []),
    ...emailPreviewRow(result),
  );

  return rows;
}

const totalRow = (result: ExportExecutionResult): readonly [string, string] => [
  'Importe total',
  formatAmount(result, result.payload.Imp_total),
];

/** Los datos del comprobante hasta las fechas, los items y el importe total (`formatExportTicketContent`). */
function formatExportPreviewContent(result: ExportExecutionResult): string[] {
  return formatExportTicketContent(formatPayloadRows(result), formatItemRows(result), totalRow(result));
}

/** CAE, vencimiento, numero e importe: el resumen del resultado. */
function formatExportResultSummary(
  result: ExportExecutionResult,
): Array<readonly [string, string | number | undefined]> {
  return [
    ['CAE', result.response.cae || MISSING_CAE_TEXT],
    ['Vencimiento CAE', formatDateLabel(result.response.caeVencimiento ?? undefined)],
    ['Número', formatVoucherNumber(result.payload.Punto_vta, result.payload.Cbte_nro)],
    ['Importe total', formatAmount(result, result.payload.Imp_total)],
  ];
}

export function formatExportResultAsText(result: ExportExecutionResult, options: ExportTextOptions = {}): string {
  return formatVoucherText(
    {
      dryRun: result.dryRun,
      environment: result.environment,
      preview: formatExportPreviewContent(result),
      raw: () => rawResponseOrNotice(result),
      response: result.response,
      summary: formatExportResultSummary(result),
      title: result.voucherKind.displayName,
      warnings: result.warnings ?? [],
      warningsOnEmission: result.warningsOnEmission,
    },
    options,
  );
}
