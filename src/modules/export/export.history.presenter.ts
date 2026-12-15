import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { formatCuit } from '../../lib/identity/format-cuit';
import { ticketPanel, withLegend } from '../../ui/components';
import { uiSymbol } from '../../ui/primitives';
import { formatMoneyLabel, MISSING_CAE_TEXT } from '../billing/billing.labels';
import { formatLatestVouchersTitle } from '../billing/voucher-names';
import { formatEnvironmentLabel } from '../config/config.schemas';
import type { ListedVoucher } from '../vouchers/voucher-history';
import {
  alignVoucherPickerRows,
  formatCurrencyRows,
  formatEmptyVoucherList,
  formatUnreadableVouchers,
  serializeUnreadable,
} from '../vouchers/voucher-history.presenter';
import { formatVoucherListingPanel, type VoucherPickerColumns } from '../vouchers/voucher-list.presenter';
import { formatVoucherNumber } from '../vouchers/voucher-number';

import { type ExportVoucherKind, getExportVoucherKindByArcaType } from './export.kinds';
import {
  type ExportItemLine,
  type ExportTextRow,
  formatExportCountryLabel,
  formatExportIncotermLabel,
  formatExportItemDescription,
  formatExportLanguageLabel,
  formatExportTicketContent,
} from './export.text-rows';
import {
  DEFAULT_EXPORT_UNIT_CODE,
  EXPORT_AMOUNT_ONLY_UNIT_NAMES,
  EXPORT_LANGUAGES,
  EXPORT_TYPES,
  type ExportIssuedVoucher,
} from './export.types';

interface ExportReport {
  readonly environment: 'produccion' | 'testing';
  readonly pointOfSale: number;
  readonly voucherKind: ExportVoucherKind;
}

export interface ExportVoucherListReport extends ExportReport {
  readonly vouchers: ReadonlyArray<ListedVoucher<ExportIssuedVoucher>>;
}

export interface ExportVoucherDetailReport extends ExportReport {
  readonly voucher: ExportIssuedVoucher;
}

/** Con la letra del comprobante en mayuscula, como en A, B y C. */
function formatAssociated(voucher: ExportIssuedVoucher): string | undefined {
  const associated = voucher.associatedVoucher;

  if (!associated) {
    return undefined;
  }

  const name = getExportVoucherKindByArcaType(associated.arcaType)?.displayName ?? `Tipo ${associated.arcaType}`;

  return `${name} ${formatVoucherNumber(associated.pointOfSale, associated.number)}`;
}

function voucherColumns(voucher: ExportIssuedVoucher): VoucherPickerColumns {
  return {
    cae: voucher.cae ? `CAE ${voucher.cae}` : '',
    date: formatArcaDateAsArgentineDate(voucher.date),
    number: formatVoucherNumber(voucher.pointOfSale, voucher.number),
    receiver: voucher.clientName,
    total: formatMoneyLabel(voucher.total, voucher.currencyCode),
  };
}

/** Filas para elegir un comprobante E en el modo interactivo: numero, fecha, cliente, total y CAE. */
export function formatExportVoucherPickerRows(
  vouchers: readonly ExportIssuedVoucher[],
  separator: string,
  width?: number,
): string[] {
  return alignVoucherPickerRows(vouchers.map(voucherColumns), separator, width);
}

/** `legend`, como en `formatVoucherListAsText`. */
export function formatExportVoucherListAsText(
  report: ExportVoucherListReport,
  { legend }: { readonly legend?: readonly string[] } = {},
): string {
  const { pointOfSale, voucherKind, vouchers } = report;

  if (vouchers.length === 0) {
    return formatEmptyVoucherList(voucherKind, pointOfSale);
  }

  const separator = uiSymbol('separator');

  const listing = formatVoucherListingPanel(
    {
      ...report,
      rows: vouchers.map((voucher) =>
        voucher.unreadable
          ? { cae: voucher.cae, number: formatVoucherNumber(pointOfSale, voucher.number), unreadable: true }
          : voucherColumns(voucher),
      ),
      title: `${formatLatestVouchersTitle(voucherKind)} ${separator} PV ${pointOfSale} ${separator} ${formatEnvironmentLabel(report.environment)}`,
    },
    legend,
  );

  return [listing, formatUnreadableVouchers(pointOfSale, vouchers)].filter(Boolean).join('\n\n');
}

/** Lo que el detalle muestra además del comprobante: nombres que salen de las tablas de ARCA, si se consultaron. */
export interface ExportVoucherDetailOptions {
  /** El nombre del país de destino, de la misma tabla que la vista previa al emitir; sin él, solo el código. */
  readonly countryName?: string;
  /** Debajo del ticket: de dónde salió el comprobante (`savedLegend`). */
  readonly legend?: readonly string[];
}

/**
 * La unidad de un ítem: sin la tabla de unidades, la de siempre (7, unidades) no se nombra, la 97 y la 99 van con su
 * nombre (`EXPORT_AMOUNT_ONLY_UNIT_NAMES`) y otra, con su código.
 */
function itemUnit(unit: number): string | undefined {
  if (unit === DEFAULT_EXPORT_UNIT_CODE) {
    return undefined;
  }

  return EXPORT_AMOUNT_ONLY_UNIT_NAMES[unit] ?? `unidad de medida ${unit}`;
}

function formatItemLines(voucher: ExportIssuedVoucher): ExportItemLine[] {
  return (voucher.items ?? []).map((item) => ({
    amount: formatMoneyLabel(item.total, voucher.currencyCode),
    description: formatExportItemDescription(item.quantity, item.description, itemUnit(item.unit), item.unit),
  }));
}

/** Como la vista previa al emitir: solo lo que el comprobante tiene. */
function formatDataRows(voucher: ExportIssuedVoucher, countryName: string | undefined): ExportTextRow[] {
  const associated = formatAssociated(voucher);
  const permits = voucher.permits ?? [];
  const language = voucher.language;

  return [
    ['Número', formatVoucherNumber(voucher.pointOfSale, voucher.number)],
    ['Fecha del comprobante', formatArcaDateAsArgentineDate(voucher.date)],
    ['Comprobante asociado', associated],
    ['Cliente', voucher.clientName],
    ['Domicilio del cliente', voucher.clientAddress],
    ['ID impositivo del cliente', voucher.clientTaxId],
    ['CUIT del país del cliente', voucher.clientCountryCuit ? formatCuit(voucher.clientCountryCuit) : undefined],
    // 0 es lo que pone services/arca si ARCA no informa el destino: no es un país de la tabla.
    [
      'País de destino',
      voucher.destinationCountry > 0 ? formatExportCountryLabel(voucher.destinationCountry, countryName) : undefined,
    ],
    ['Tipo de exportación', `${voucher.exportType} - ${EXPORT_TYPES[voucher.exportType]}`],
    ['Actividad', voucher.activities.length > 0 ? voucher.activities.join(', ') : undefined],
    ['Permisos de embarque', permits.length > 0 ? permits.map(({ permit }) => permit).join(', ') : undefined],
    ['Incoterm', formatExportIncotermLabel(voucher.incoterm, voucher.incotermDescription)],
    ['Idioma', language ? formatExportLanguageLabel(language, EXPORT_LANGUAGES[language]) : undefined],
    ['Forma de pago', voucher.paymentTerms],
    // 0 es lo que pone services/arca si ARCA no informa la cotización: una real nunca es 0.
    ...formatCurrencyRows(
      voucher.currencyCode,
      voucher.exchangeRate > 0 ? voucher.exchangeRate : undefined,
      voucher.sameCurrency,
    ),
  ];
}

/**
 * El detalle de un comprobante E (`consultar` y el asistente), con las filas de la vista previa al emitir y la moneda
 * como la ficha de A, B y C. Los ítems van entre los datos y el importe total, como en la vista previa.
 */
export function formatExportVoucherDetailAsText(
  report: ExportVoucherDetailReport,
  { countryName, legend = [] }: ExportVoucherDetailOptions = {},
): string {
  const { voucher, voucherKind } = report;
  const content = formatExportTicketContent(
    formatDataRows(voucher, countryName),
    formatItemLines(voucher),
    ['Importe total', formatMoneyLabel(voucher.total, voucher.currencyCode)],
    [
      ['CAE', voucher.cae || MISSING_CAE_TEXT],
      ['Vencimiento CAE', voucher.caeExpiration ? formatArcaDateAsArgentineDate(voucher.caeExpiration) : undefined],
    ],
  );

  const ticket = ticketPanel(voucherKind.displayName, content, {
    footer: voucher.result === 'A' ? 'APROBADO' : voucher.result === 'R' ? 'RECHAZADO' : undefined,
    tone: voucher.result === 'R' ? 'danger' : 'success',
  });

  return withLegend(ticket, legend);
}

function serializeKind(voucherKind: ExportVoucherKind): Record<string, unknown> {
  return { atajo: voucherKind.shortcut, comprobante: voucherKind.displayName, tipoArca: voucherKind.arcaType };
}

/** Con las mismas claves que `exportacion` del JSON al emitir, donde coinciden. */
function serializeVoucher(voucher: ExportIssuedVoucher): Record<string, unknown> {
  const associated = voucher.associatedVoucher;

  return {
    actividad: voucher.activities,
    cae: voucher.cae ?? null,
    caeVencimiento: voucher.caeExpiration ?? null,
    cliente: voucher.clientName,
    comprobanteAsociado: associated
      ? {
          atajo: getExportVoucherKindByArcaType(associated.arcaType)?.shortcut ?? null,
          numero: associated.number,
          puntoVenta: associated.pointOfSale,
          tipoArca: associated.arcaType,
        }
      : null,
    cotizacion: voucher.exchangeRate,
    cuitPaisCliente: voucher.clientCountryCuit ?? null,
    destino: { codigo: voucher.destinationCountry },
    domicilioCliente: voucher.clientAddress,
    fecha: voucher.date,
    idImpositivo: voucher.clientTaxId ?? null,
    moneda: voucher.currencyCode,
    numero: voucher.number,
    // Aditivo, con la forma de `exportacion.permisos` al emitir; vacio si no tiene o no se sabe.
    permisos: (voucher.permits ?? []).map((permit) => ({
      Dst_merc: permit.destination ?? null,
      Id_permiso: permit.permit,
    })),
    resultado: voucher.result ?? null,
    tipoExpo: voucher.exportType,
    total: voucher.total,
  };
}

export function serializeExportVoucherList(report: ExportVoucherListReport) {
  return {
    ...serializeKind(report.voucherKind),
    comprobantes: report.vouchers.map((voucher) =>
      voucher.unreadable ? serializeUnreadable(voucher) : serializeVoucher(voucher),
    ),
    entorno: report.environment,
    puntoVenta: report.pointOfSale,
  };
}

export function serializeExportVoucherDetail(report: ExportVoucherDetailReport): Record<string, unknown> {
  return {
    ...serializeKind(report.voucherKind),
    ...serializeVoucher(report.voucher),
    entorno: report.environment,
    puntoVenta: report.pointOfSale,
  };
}
