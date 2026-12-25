import { formatArgentineDate } from '../lib/dates/argentine-date-time';
import { formatCuit } from '../lib/identity/format-cuit';
import { formatArgentineNumber } from '../lib/numbers/argentine-amount';
import { lowerFirst } from '../lib/text/title-case';
import { formatCurrencyLabel, formatMoneyLabel } from '../modules/catalog/labels';
import { getVoucherKindByArcaType, isWithheld } from '../modules/catalog/voucher-kind-map';
import { formatVoucherPlural } from '../modules/catalog/voucher-names';
import {
  arcaVoucherName,
  isCreditNoteType,
  isExportVoucherType,
  namedVoucherKind,
  voucherRangeLabel,
} from '../modules/catalog/voucher-types';
import { formatEnvironmentLabel } from '../modules/config/config.schemas';
import { type PeriodVouchers, signedCents } from '../modules/period-vouchers/period-vouchers';
import type { ClientFilter } from '../modules/period-vouchers/period-vouchers.client';
import type { PeriodVouchersOwner } from '../modules/period-vouchers/period-vouchers.export';
import type { MissingVouchers } from '../modules/period-vouchers/period-vouchers.missing';
import { voucherShortcut } from '../modules/vouchers/voucher-fetch-command';
import { formatReceiver } from '../modules/vouchers/voucher-history.presenter';
import { formatVoucherTableLines, type VoucherTableRow } from '../modules/vouchers/voucher-list.presenter';
import { formatVoucherNumber } from '../modules/vouchers/voucher-number';
import { fromCents } from '../modules/vouchers/voucher-record.values';
import type { StoredVoucherRecord } from '../modules/vouchers/voucher-record-store';
import type { VoucherDateRange } from '../modules/vouchers/voucher-series';
import {
  attentionNoticesPanel,
  type KeyValueRow,
  listingPanel,
  noticePanel,
  renderKeyValueRows,
  sheetPanel,
  uiSymbol,
  withLegend,
} from '../ui';

import { displayPath, plural } from './output-texts';

/*
 * Lo que ve quien corre `arcli comprobantes`: la tabla de `ultimos` con los del período, una ficha con cuántos son y el
 * total de cada moneda, y un aviso si pueden faltar números. Al exportar, la tabla queda en el archivo.
 */

/** Siempre: sin esto, el total se lee como todo lo facturado. */
const savedOnly = (assistant: boolean) =>
  assistant
    ? 'Son los guardados en esta computadora: puede faltar lo que hiciste por fuera de ARCLI.'
    : 'Son los guardados en esta computadora. Para sumar lo que hiciste por fuera de ARCLI, bajalo de ARCA e importalo con `arcli comprobantes importar`.';

/** Cuántos números que faltan se listan; el resto se cuenta. */
const MAX_LISTED_MISSING = 10;

/** `15/11/2026`, o `01/11/2026 a 30/11/2026`. */
export function formatRange({ desde, hasta }: VoucherDateRange): string {
  return desde === hasta ? formatArgentineDate(desde) : `${formatArgentineDate(desde)} a ${formatArgentineDate(hasta)}`;
}

/** El receptor como en `ultimos`: el nombre o, si no está guardado, el documento. */
function receiverOf(record: StoredVoucherRecord): string {
  if (record.receptorNombre || isExportVoucherType(record.tipo)) {
    return record.receptorNombre ?? '';
  }

  return record.receptorTipoDocumento === undefined
    ? ''
    : formatReceiver({
        documentNumber: Number(record.receptorNumeroDocumento ?? 0),
        documentTypeCode: record.receptorTipoDocumento,
      });
}

/** El atajo o, si no tiene o es un A sujeto a retención (el atajo es el mismo que el del común), el código de ARCA. */
function rowType(tipo: number): string {
  const kind = getVoucherKindByArcaType(tipo);

  return kind && isWithheld(kind) ? String(tipo) : voucherShortcut(tipo);
}

/** La fila que lleva el código de ARCA, que solo no dice qué es. */
export function codeNames(records: ReadonlyArray<Pick<StoredVoucherRecord, 'tipo'>>): string[] {
  const codes = [...new Set(records.map(({ tipo }) => tipo))]
    .filter((tipo) => rowType(tipo) === String(tipo))
    .toSorted((a, b) => a - b);

  return codes.length === 0
    ? []
    : [`Códigos de ARCA: ${codes.map((tipo) => `${tipo}, ${lowerFirst(arcaVoucherName(tipo))}`).join('; ')}.`];
}

/** Cada fila arranca con el atajo: con el número alcanza para `arcli consultar`. */
export function tableRows<
  R extends Pick<StoredVoucherRecord, 'fecha' | 'moneda' | 'numero' | 'puntoVenta' | 'tipo' | 'totalCentavos'>,
>(records: readonly R[], detailOf: (record: R) => string): VoucherTableRow[] {
  const width = Math.max(...records.map(({ tipo }) => rowType(tipo).length));

  return records.map((record) => ({
    date: formatArgentineDate(record.fecha),
    detail: detailOf(record),
    number: `${rowType(record.tipo).padEnd(width)} ${formatVoucherNumber(record.puntoVenta, record.numero)}`,
    total: formatMoneyLabel(fromCents(signedCents(record.tipo, record.totalCentavos)), record.moneda),
  }));
}

/** El alias; sin alias, la razón social, y el documento de quien no está guardado. */
function clientLabel({ alias, nombre, numeroDocumento }: ClientFilter): string | undefined {
  const name = alias ?? nombre;

  if (name !== undefined || numeroDocumento === undefined) {
    return name;
  }

  return numeroDocumento.length === 11 ? formatCuit(numeroDocumento) : formatArgentineNumber(Number(numeroDocumento));
}

/** Lo que se pidió (`asked`) y los totales. Con una sola moneda, su cantidad es la de arriba. */
export function totalsSheet(
  asked: readonly KeyValueRow[],
  { cantidad: found, totales }: Pick<PeriodVouchers, 'totales'> & { readonly cantidad: number },
  file: string | undefined,
): string {
  const separator = ` ${uiSymbol('separator')} `;
  const count = (cantidad: number) => plural(cantidad, 'comprobante', 'comprobantes');
  const totals = totales.map(({ cantidad, moneda, totalCentavos }): KeyValueRow => {
    const total = formatMoneyLabel(fromCents(totalCentavos), moneda);

    return totales.length === 1 && moneda !== undefined
      ? ['Total', total]
      : [formatCurrencyLabel(moneda) ?? 'Sin la moneda guardada', `${total}${separator}${count(cantidad)}`];
  });
  const rows: KeyValueRow[] = [...asked, ['Cantidad', count(found)], ...totals, ['Archivo', file]];

  return sheetPanel(
    'Totales',
    renderKeyValueRows(rows),
    file === undefined ? undefined : { footer: 'EXPORTADO', tone: 'success' },
  );
}

function summarySheet({ filtros, periodo, records, totales }: PeriodVouchers, file: string | undefined): string {
  return totalsSheet(
    [
      // También con la tabla: en una terminal angosta el título no lo muestra.
      ['Período', formatRange(periodo)],
      ['Tipo', filtros.tipo === undefined ? undefined : namedVoucherKind(filtros.tipo).displayName],
      ['Punto de venta', filtros.puntoVenta],
      ['Cliente', filtros.cliente && clientLabel(filtros.cliente)],
    ],
    { cantidad: records.length, totales },
    file,
  );
}

function missingText(
  { comando, desde, detalle, hasta, puntoVenta, tipo }: MissingVouchers,
  assistant: boolean,
): string {
  const what =
    hasta === null
      ? `${formatVoucherPlural(namedVoucherKind(tipo))} del pv ${puntoVenta}, desde el número ${desde}, si hay`
      : voucherRangeLabel(tipo, puntoVenta, desde, hasta);

  return assistant ? what : `${what}: \`${comando}\`${detalle ? `. ${detalle}` : ''}`;
}

/** En el asistente no se mandan comandos: se traen con su opción. */
function missingPanel({ faltantes, filtros }: PeriodVouchers, assistant: boolean): string {
  const more = faltantes.length - MAX_LISTED_MISSING;

  return attentionNoticesPanel('Avisos', [
    {
      items: [
        ...faltantes.slice(0, MAX_LISTED_MISSING).map((missing) => missingText(missing, assistant)),
        ...(more > 0 ? [assistant ? `${more} más` : `${more} más: están todos en \`--json\``] : []),
      ],
      text: `Pueden faltar comprobantes del período${filtros.cliente ? ', de cualquier receptor' : ''}: estos números no están guardados. ${assistant ? 'Se traen con "Traer de ARCA los que faltan".' : 'Los traés con su comando.'}`,
    },
  ]);
}

/** `file`: el archivo que se escribió. `assistant`: en el asistente, sin mandar a escribir comandos para traer. */
export function formatPeriodVouchersAsText(
  result: PeriodVouchers,
  {
    assistant = false,
    environment,
    file,
  }: Pick<PeriodVouchersOwner, 'environment'> & { readonly assistant?: boolean; readonly file?: string },
): string {
  const { faltantes, periodo, records } = result;
  const where = file === undefined ? undefined : displayPath(file);
  const missing = faltantes.length === 0 ? [] : [missingPanel(result, assistant)];

  if (records.length === 0) {
    const filtered = Object.values(result.filtros).some((filter) => filter !== undefined);
    const empty = `No hay comprobantes guardados${filtered ? ' con esos filtros' : ''}: ${formatRange(periodo)}, ${formatEnvironmentLabel(environment)}.`;
    const written = where === undefined ? '' : `\n\nSe creó ${where}, sin comprobantes.`;

    return [withLegend(noticePanel(`${empty}${written}`, 'muted'), [savedOnly(assistant)]), ...missing].join('\n\n');
  }

  const legend = [
    savedOnly(assistant),
    ...(records.some(({ tipo }) => isCreditNoteType(tipo)) ? ['Las notas de crédito restan.'] : []),
  ];
  const summary = summarySheet(result, where);

  if (where !== undefined) {
    return [withLegend(summary, legend), ...missing].join('\n\n');
  }

  const separator = ` ${uiSymbol('separator')} `;
  const listing = listingPanel(
    ['Comprobantes', formatRange(periodo), formatEnvironmentLabel(environment)].join(separator),
    formatVoucherTableLines(tableRows(records, receiverOf), 'Receptor'),
    {
      legend: [
        ...legend,
        ...codeNames(records),
        `El detalle de uno, con su CAE: ${assistant ? '"Mis comprobantes", en Consultas' : '`arcli consultar <tipo> <número> --pv <punto de venta>`'}.`,
      ],
    },
  );

  return [listing, summary, ...missing].join('\n\n');
}
