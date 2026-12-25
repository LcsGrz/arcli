import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatCuit } from '../../lib/identity/format-cuit';
import { formatExchangeRate } from '../../lib/numbers/argentine-amount';
import { joinWithAnd } from '../../lib/text/join-with-and';
import {
  alignCells,
  attentionNoticesPanel,
  attentionPanel,
  noticePanel,
  ticketPanel,
  withLegend,
} from '../../ui/components';
import { renderKeyValueRows, resolveKeyValueLabelWidth, uiSymbol, visibleWidth } from '../../ui/primitives';
import { resolveIvaRateLabel } from '../billing/billing.amounts';
import {
  CONSUMER_DOCUMENT_TYPE_CODE,
  CONSUMER_IVA_CONDITION_CODE,
  documentTypeFromCode,
  documentTypeLabel,
  isTaxIdDocumentType,
} from '../catalog/arca-codes';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import {
  formatConceptLabel,
  formatCurrencyLabel,
  formatFceOptionalRow,
  formatIvaConditionLabel,
  formatMoneyLabel,
  formatNumericLabel,
  formatTaxIdLabel,
  MISSING_CAE_TEXT,
} from '../catalog/labels';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { getVoucherKindByArcaType } from '../catalog/voucher-kind-map';
import { formatLatestVouchersTitle, formatNoVouchersEmitted, type NamedVoucher } from '../catalog/voucher-names';
import type { FacturaA } from '../catalog/voucher-values';
import { formatEnvironmentLabel } from '../config/config.schemas';

import { voucherCommandType } from './voucher-fetch-command';
import type { IssuedVoucher, ListedVoucher, UnreadableVoucher } from './voucher-history';
import { formatVoucherListingPanel, type VoucherListRow, type VoucherPickerColumns } from './voucher-list.presenter';
import type { VoucherOrigin } from './voucher-lookup';
import { formatVoucherNumber } from './voucher-number';

export interface VoucherListReport {
  readonly environment: 'produccion' | 'testing';
  readonly pointOfSale: number;
  readonly voucherKind: VoucherKindDefinition;
  readonly vouchers: ReadonlyArray<ListedVoucher<IssuedVoucher>>;
}

export interface VoucherDetailReport {
  readonly environment: 'produccion' | 'testing';
  readonly pointOfSale: number;
  readonly voucher: IssuedVoucher;
  readonly voucherKind: VoucherKindDefinition;
}

export function formatReceiver(voucher: Pick<IssuedVoucher, 'documentNumber' | 'documentTypeCode'>): string {
  if (voucher.documentTypeCode === CONSUMER_DOCUMENT_TYPE_CODE) {
    return 'Consumidor final';
  }

  // `documentTypeLabel` devuelve el código solo para uno desconocido: acá va con "Doc" adelante.
  const label = documentTypeFromCode(voucher.documentTypeCode)
    ? documentTypeLabel(voucher.documentTypeCode)
    : `Doc ${voucher.documentTypeCode}`;

  const number = isTaxIdDocumentType(voucher.documentTypeCode)
    ? formatCuit(voucher.documentNumber)
    : formatNumericLabel(voucher.documentNumber);

  return `${label} ${number}`;
}

/**
 * El pie de `consultar` si salió de lo guardado (LIBRO-1 PR 3a): "Guardado en esta computadora el DD/MM/AAAA", con el
 * día en Argentina. De ARCA, sin pie.
 */
export function savedLegend(origin: VoucherOrigin): string[] {
  return origin.kind === 'local' ? [`Guardado en esta computadora el ${formatArgentineDate(origin.savedAt)}`] : [];
}

/** Titulo del listado de ultimos comprobantes, tambien usado por el selector del modo interactivo. */
function formatVoucherListTitle(report: Omit<VoucherListReport, 'vouchers'>): string {
  const separator = uiSymbol('separator');

  return `${formatLatestVouchersTitle(report.voucherKind)} ${separator} PV ${report.pointOfSale} ${separator} ${formatEnvironmentLabel(report.environment)}`;
}

/** Los que ARCA tiene y no se pudieron leer, con que no hay que repetirlos. Sin ninguno, vacio. */
function unreadableNotice(
  pointOfSale: number,
  vouchers: ReadonlyArray<ListedVoucher<object>>,
  describe: (count: number) => string,
): string {
  const labels = vouchers.filter(isUnreadable).map(({ number }) => formatVoucherNumber(pointOfSale, number));

  if (labels.length === 0) {
    return '';
  }

  return attentionNoticesPanel('Avisos', [
    `${describe(labels.length)}: ${joinWithAnd(labels)}. ${labels.length === 1 ? 'Existe en ARCA: no lo repitas.' : 'Existen en ARCA: no los repitas.'}`,
  ]);
}

function isUnreadable(voucher: ListedVoucher<object>): voucher is UnreadableVoucher {
  return 'unreadable' in voucher && voucher.unreadable === true;
}

/** El aviso de `ultimos`, que los muestra en su lugar. */
export function formatUnreadableVouchers(pointOfSale: number, vouchers: ReadonlyArray<ListedVoucher<object>>): string {
  return unreadableNotice(
    pointOfSale,
    vouchers,
    (count) => `ARCLI no pudo leer los datos de ${count === 1 ? '1 comprobante' : `${count} comprobantes`}`,
  );
}

/** El aviso de las listas del asistente, que no los muestran: no se pueden elegir. */
export function formatSkippedVouchers(pointOfSale: number, vouchers: ReadonlyArray<ListedVoucher<object>>): string {
  return unreadableNotice(
    pointOfSale,
    vouchers,
    (count) =>
      `${count === 1 ? 'No se muestra 1 comprobante' : `No se muestran ${count} comprobantes`}, porque ARCLI no pudo leer sus datos`,
  );
}

/** El que no se pudo leer en `comprobantes`: solo lo que se sabe de el. */
export function serializeUnreadable(voucher: UnreadableVoucher): Record<string, unknown> {
  return {
    cae: voucher.cae,
    error: 'No se pudieron leer los datos que devolvió ARCA.',
    numero: voucher.number,
  };
}

/** Las columnas de una fila de `ultimos`, o el número y el CAE si no se pudo leer. */
function voucherListRow(pointOfSale: number, voucher: ListedVoucher<IssuedVoucher>): VoucherListRow {
  return voucher.unreadable
    ? { cae: voucher.cae, number: formatVoucherNumber(pointOfSale, voucher.number), unreadable: true }
    : voucherColumns(pointOfSale, voucher);
}

/** Lo mínimo que se deja al receptor en el selector antes de sacar columnas: menos no se reconoce. */
const MIN_PICKER_RECEIVER_WIDTH = 12;

/** Qué columnas lleva una fila del selector y en qué lugar van el receptor (el que se recorta) y el total. */
interface PickerLayout {
  readonly cells: (column: VoucherPickerColumns) => string[];
  readonly receiver: number;
  readonly total: number;
}

/** Sin CAE ni fecha: la que queda si ninguna entra. */
const NARROWEST_LAYOUT: PickerLayout = {
  cells: (column) => [column.number, column.receiver, column.total],
  receiver: 1,
  total: 2,
};

/** De la más completa a la más angosta: primero sale el CAE y después la fecha; el número y el total quedan siempre. */
const PICKER_LAYOUTS: readonly PickerLayout[] = [
  { cells: (column) => [column.number, column.date, column.receiver, column.total, column.cae], receiver: 2, total: 3 },
  { cells: (column) => [column.number, column.date, column.receiver, column.total], receiver: 2, total: 3 },
  NARROWEST_LAYOUT,
];

/** Si en `width` el receptor entra entero o con al menos `MIN_PICKER_RECEIVER_WIDTH` columnas. */
function receiverFits(rows: ReadonlyArray<readonly string[]>, receiver: number, gap: string, width: number): boolean {
  const widths = Array.from({ length: Math.max(0, ...rows.map((row) => row.length)) }, (_, column) =>
    Math.max(0, ...rows.map((row) => visibleWidth(row[column] ?? ''))),
  ).filter((columnWidth) => columnWidth > 0);
  const receiverWidth = Math.max(0, ...rows.map((row) => visibleWidth(row[receiver] ?? '')));
  const others = widths.reduce((sum, columnWidth) => sum + columnWidth, 0) - receiverWidth;
  const room = width - others - visibleWidth(gap) * (widths.length - 1);

  return room >= Math.min(receiverWidth, MIN_PICKER_RECEIVER_WIDTH);
}

/**
 * Las filas del selector: número, fecha, receptor, total y CAE, separados por `separator`, cada columna tan ancha como
 * el dato más largo de la lista, medido en columnas visibles. Con `width`, los separadores se agrandan para que las
 * filas lleguen a ese ancho y, si no entran, el receptor se recorta con `…` (`alignCells`, la misma función de filas
 * que `ultimos`); si así le quedaría muy poco lugar, primero sale el CAE y después la fecha. La usan A, B y C y también
 * la E, que tiene cliente en vez de receptor con documento.
 */
export function alignVoucherPickerRows(
  columns: readonly VoucherPickerColumns[],
  separator: string,
  width?: number,
): string[] {
  const layout =
    PICKER_LAYOUTS.find(
      ({ cells, receiver }) => width === undefined || receiverFits(columns.map(cells), receiver, separator, width),
    ) ?? NARROWEST_LAYOUT;
  const align = Array.from({ length: 5 }, (_, column) => (column === layout.total ? 'end' : 'start'));

  return alignCells(columns.map(layout.cells), {
    align,
    gap: separator,
    shrink: layout.receiver,
    stretch: true,
    width,
  });
}

function voucherColumns(pointOfSale: number, voucher: IssuedVoucher): VoucherPickerColumns {
  return {
    cae: voucher.cae ? `CAE ${voucher.cae}` : '',
    date: formatArcaDateAsArgentineDate(voucher.date),
    number: formatVoucherNumber(pointOfSale, voucher.number),
    receiver: formatReceiver(voucher),
    total: formatMoneyLabel(voucher.total, voucher.currency),
  };
}

/** Filas para elegir un comprobante A, B o C: numero, fecha, receptor, total y CAE. */
export function formatVoucherPickerRows(
  pointOfSale: number,
  vouchers: readonly IssuedVoucher[],
  separator: string,
  width?: number,
): string[] {
  return alignVoucherPickerRows(
    vouchers.map((voucher) => voucherColumns(pointOfSale, voucher)),
    separator,
    width,
  );
}

/**
 * La lista vacía de comprobantes de un punto de venta, en el aviso gris de toda lista vacía (design system, "Un tipo, un
 * componente"): la de `ultimos`, la de la E y la del selector del asistente salen de acá.
 */
export function formatEmptyVoucherList(voucherKind: NamedVoucher, pointOfSale: number): string {
  return noticePanel(`${formatNoVouchersEmitted(voucherKind)} en el punto de venta ${pointOfSale}.`, 'muted');
}

/** `legend`: lo que va debajo del listado (de dónde salieron los datos), como en `listingPanel`. */
export function formatVoucherListAsText(
  report: VoucherListReport,
  { facturaA, legend }: { readonly facturaA?: FacturaA; readonly legend?: readonly string[] } = {},
): string {
  const { pointOfSale, voucherKind, vouchers } = report;

  if (vouchers.length === 0) {
    return formatEmptyVoucherList(voucherKind, pointOfSale);
  }

  const listing = formatVoucherListingPanel(
    {
      ...report,
      commandType: voucherCommandType(voucherKind.arcaType, facturaA),
      rows: vouchers.map((voucher) => voucherListRow(pointOfSale, voucher)),
      title: formatVoucherListTitle(report),
    },
    legend,
  );

  return [listing, formatUnreadableVouchers(pointOfSale, vouchers)].filter(Boolean).join('\n\n');
}

function serializeVoucher(voucher: IssuedVoucher): Record<string, unknown> {
  return {
    cae: voucher.cae ?? null,
    caeVencimiento: voucher.caeExpiration ?? null,
    concepto: voucher.concept ?? null,
    cotizacion: voucher.exchangeRate ?? null,
    fecha: voucher.date,
    importes: {
      exento: voucher.exemptAmount ?? 0,
      iva: voucher.ivaAmount,
      neto: voucher.netAmount,
      noGravado: voucher.untaxedAmount ?? 0,
      total: voucher.total,
      tributos: voucher.taxesAmount ?? 0,
    },
    moneda: voucher.currency ?? null,
    numero: voucher.number,
    numeroDocumento: voucher.documentNumber,
    resultado: voucher.result ?? null,
    tipoDocumento: voucher.documentTypeCode,
    ...serializeVoucherExtras(voucher),
  };
}

/**
 * Lo que `getVoucherInfo` del SDK descartaba (SDK-13), con las claves de `--cargar` donde coinciden. Son campos
 * nuevos: las listas salen vacias y el resto en `null` si ARCA no los informa.
 */
function serializeVoucherExtras(voucher: IssuedVoucher): Record<string, unknown> {
  return {
    alicuotasIva: (voucher.ivaAliquots ?? []).map((aliquot) => ({
      baseImponible: aliquot.base,
      id: aliquot.id,
      importe: aliquot.amount,
    })),
    comprobantesAsociados: (voucher.associatedVouchers ?? []).map((associated) => ({
      atajo: getVoucherKindByArcaType(associated.arcaType)?.shortcut ?? null,
      cuit: associated.cuit ?? null,
      fecha: associated.date ?? null,
      numero: associated.number,
      puntoVenta: associated.pointOfSale,
      tipoArca: associated.arcaType,
    })),
    condicionIvaReceptor: voucher.receiverIvaConditionCode ?? null,
    mismaMoneda: voucher.sameCurrency ?? null,
    observaciones: voucher.observations ?? [],
    opcionales: (voucher.optionals ?? []).map((optional) => ({ id: optional.id, valor: optional.value })),
    periodoAsociado: voucher.associatedPeriod
      ? { desde: voucher.associatedPeriod.from, hasta: voucher.associatedPeriod.to }
      : null,
    servicioDesde: voucher.serviceFrom ?? null,
    servicioHasta: voucher.serviceTo ?? null,
    tributos: (voucher.taxes ?? []).map((tax) => ({
      alicuota: tax.rate,
      baseImponible: tax.base,
      descripcion: tax.description ?? null,
      id: tax.id,
      importe: tax.amount,
    })),
    vencimientoPago: voucher.paymentDueDate ?? null,
  };
}

/** El tipo de un comprobante en el `--json` de `ultimos`, `consultar` y `pdf generar`. */
export function serializeVoucherKind(
  voucherKind: Pick<VoucherKindDefinition, 'arcaType'> & { readonly displayName: string; readonly shortcut: string },
): Record<string, unknown> {
  return { atajo: voucherKind.shortcut, comprobante: voucherKind.displayName, tipoArca: voucherKind.arcaType };
}

export function serializeVoucherList(report: VoucherListReport) {
  return {
    ...serializeVoucherKind(report.voucherKind),
    comprobantes: report.vouchers.map((voucher) =>
      voucher.unreadable ? serializeUnreadable(voucher) : serializeVoucher(voucher),
    ),
    entorno: report.environment,
    puntoVenta: report.pointOfSale,
  };
}

export function serializeVoucherDetail(report: VoucherDetailReport): Record<string, unknown> {
  return {
    ...serializeVoucherKind(report.voucherKind),
    ...serializeVoucher(report.voucher),
    entorno: report.environment,
    puntoVenta: report.pointOfSale,
  };
}

/** Una fila sin valor no se muestra (renderKeyValueRows). */
type Row = readonly [string, string | undefined];

/** El IVA del receptor, salvo el de consumidor final sin identificar, que ya dice la fila del receptor. */
function formatReceiverIvaRows(voucher: IssuedVoucher): Row[] {
  const code = voucher.receiverIvaConditionCode;

  // Un comprobante viejo puede traer 0: no es una condicion, es que no se informo.
  if (code === undefined || code === 0) {
    return [];
  }

  if (voucher.documentTypeCode === CONSUMER_DOCUMENT_TYPE_CODE && code === CONSUMER_IVA_CONDITION_CODE) {
    return [];
  }

  return [['IVA receptor', formatIvaConditionLabel(code)]];
}

/** Una alicuota: su tasa. Varias: el IVA y la base de cada una. Como en la vista previa al emitir. */
function formatIvaAliquotRows(voucher: IssuedVoucher): Row[] {
  const aliquots = voucher.ivaAliquots ?? [];
  const label = (id: number) => resolveIvaRateLabel(id) ?? String(id);

  if (aliquots.length === 1 && aliquots[0]) {
    return [['Alícuota de IVA', label(aliquots[0].id)]];
  }

  return aliquots.map((aliquot) => [
    `IVA ${label(aliquot.id)}`,
    `${formatMoneyLabel(aliquot.amount, voucher.currency)} sobre ${formatMoneyLabel(aliquot.base, voucher.currency)}`,
  ]);
}

function formatTaxRows(voucher: IssuedVoucher): Row[] {
  return (voucher.taxes ?? []).map((tax) => [
    tax.description ?? `Tributo ${tax.id}`,
    formatMoneyLabel(tax.amount, voucher.currency),
  ]);
}

/**
 * La moneda y, si no es en pesos, la cotización y si se paga en la misma moneda (solo si es así). Sin cotización
 * (`undefined`), esa fila no va. Lo comparten el detalle de A/B/C y el de la E.
 */
export function formatCurrencyRows(
  currency: string | undefined,
  exchangeRate: number | undefined,
  sameCurrency: boolean | undefined,
): Row[] {
  const rows: Row[] = [['Moneda', formatCurrencyLabel(currency)]];

  if (currency && currency !== ARCA_LOCAL_CURRENCY_CODE) {
    rows.push(['Cotización', exchangeRate === undefined ? undefined : formatExchangeRate(exchangeRate)]);

    if (sameCurrency) rows.push(['Pago en la misma moneda', 'Sí']);
  }

  return rows;
}

/** Periodo de servicio, vencimiento del pago, asociados, periodo asociado y opcionales de FCE: solo si hay. */
function formatVoucherExtraRows(voucher: IssuedVoucher): Row[] {
  const rows: Row[] = [];

  if (voucher.serviceFrom) rows.push(['Servicio desde', formatArcaDateAsArgentineDate(voucher.serviceFrom)]);
  if (voucher.serviceTo) rows.push(['Servicio hasta', formatArcaDateAsArgentineDate(voucher.serviceTo)]);
  if (voucher.paymentDueDate) {
    rows.push(['Vencimiento del pago', formatArcaDateAsArgentineDate(voucher.paymentDueDate)]);
  }

  for (const associated of voucher.associatedVouchers ?? []) {
    const name = getVoucherKindByArcaType(associated.arcaType)?.displayName ?? `Tipo ${associated.arcaType}`;

    rows.push(
      ['Comprobante asociado', name],
      ['Número asociado', formatVoucherNumber(associated.pointOfSale, associated.number)],
    );

    if (associated.cuit) rows.push(['CUIT asociado', formatTaxIdLabel(associated.cuit)]);
    if (associated.date) rows.push(['Fecha asociado', formatArcaDateAsArgentineDate(associated.date)]);
  }

  if (voucher.associatedPeriod) {
    rows.push([
      'Período asociado',
      `${formatArcaDateAsArgentineDate(voucher.associatedPeriod.from)} al ${formatArcaDateAsArgentineDate(voucher.associatedPeriod.to)}`,
    ]);
  }

  for (const optional of voucher.optionals ?? []) {
    const row = formatFceOptionalRow(optional.id, optional.value);

    if (row) rows.push(row);
  }

  return rows;
}

/** `legend`, debajo del ticket y antes de las observaciones: de dónde salió el comprobante (`savedLegend`). */
export function formatVoucherDetailAsText(
  report: VoucherDetailReport,
  { legend = [] }: { readonly legend?: readonly string[] } = {},
): string {
  const { pointOfSale, voucher, voucherKind } = report;
  const rows: Row[] = [
    ['Número', formatVoucherNumber(pointOfSale, voucher.number)],
    ['Fecha del comprobante', formatArcaDateAsArgentineDate(voucher.date)],
    // Lo guardado en esta computadora trae la razón social (ARCA no la informa): va arriba y el documento, debajo.
    ['Receptor', voucher.receiverName ?? formatReceiver(voucher)],
    ['Documento del receptor', voucher.receiverName ? formatReceiver(voucher) : undefined],
    ...formatReceiverIvaRows(voucher),
    // 0 no es un concepto de ARCA: sin dato, la fila no va.
    ['Concepto', voucher.concept ? formatConceptLabel(voucher.concept) : undefined],
    ...formatCurrencyRows(voucher.currency, voucher.exchangeRate, voucher.sameCurrency),
  ];

  rows.push(['Importe neto', formatMoneyLabel(voucher.netAmount, voucher.currency)]);

  if (voucher.ivaAmount) rows.push(['Importe IVA', formatMoneyLabel(voucher.ivaAmount, voucher.currency)]);

  rows.push(...formatIvaAliquotRows(voucher));

  if (voucher.exemptAmount) rows.push(['Importe exento', formatMoneyLabel(voucher.exemptAmount, voucher.currency)]);
  if (voucher.untaxedAmount)
    rows.push(['Importe no gravado', formatMoneyLabel(voucher.untaxedAmount, voucher.currency)]);
  if (voucher.taxesAmount) rows.push(['Importe tributos', formatMoneyLabel(voucher.taxesAmount, voucher.currency)]);

  rows.push(
    ...formatTaxRows(voucher),
    ['Importe total', formatMoneyLabel(voucher.total, voucher.currency)],
    ...formatVoucherExtraRows(voucher),
    ['CAE', voucher.cae || MISSING_CAE_TEXT],
  );

  if (voucher.caeExpiration) {
    rows.push(['Vencimiento CAE', formatArcaDateAsArgentineDate(voucher.caeExpiration)]);
  }

  const ticket = ticketPanel(
    voucherKind.displayName,
    renderKeyValueRows(rows, { labelWidth: resolveKeyValueLabelWidth('ticket', rows), panel: 'ticket' }),
    {
      footer: voucher.result === 'A' ? 'APROBADO' : voucher.result === 'R' ? 'RECHAZADO' : undefined,
      tone: voucher.result === 'R' ? 'danger' : 'success',
    },
  );
  const observations = voucher.observations ?? [];
  const withOrigin = withLegend(ticket, legend);

  return observations.length > 0
    ? [
        withOrigin,
        attentionPanel('Observaciones', observations.map((item, index) => `${index + 1}. ${item}`).join('\n')),
      ].join('\n\n')
    : withOrigin;
}
