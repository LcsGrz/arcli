import { formatArgentineDate } from '../lib/dates/argentine-date-time';
import { lowerFirst } from '../lib/text/title-case';
import { arcaVoucherName, isCreditNoteType } from '../modules/catalog/voucher-types';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../modules/config/config.schemas';
import type { ListedReceived, ReceivedVouchers } from '../modules/period-vouchers/received-vouchers';
import { voucherShortcutByArcaType } from '../modules/vouchers/voucher-fetch-command';
import { formatReceiver } from '../modules/vouchers/voucher-history.presenter';
import { formatVoucherTableLines } from '../modules/vouchers/voucher-list.presenter';
import { listingPanel, noticePanel, uiSymbol, withLegend } from '../ui';

import { displayPath } from './output-texts';
import { formatRange, tableRows, totalsSheet } from './period-vouchers-output';

/* Lo que ve quien corre `arcli comprobantes --recibidos`: la tabla con el emisor y cuánto suman. */

const issuerOf = ({ emisorNombre, emisorNumeroDocumento, emisorTipoDocumento }: ListedReceived) =>
  emisorNombre ??
  formatReceiver({ documentNumber: Number(emisorNumeroDocumento), documentTypeCode: emisorTipoDocumento });

/** La fila de uno sin atajo lleva su código de ARCA, que solo no dice qué es. */
function codeNames(records: readonly ListedReceived[]): string[] {
  const codes = [...new Set(records.map(({ tipo }) => tipo))]
    .filter((tipo) => voucherShortcutByArcaType(tipo) === undefined)
    .toSorted((a, b) => a - b);

  return codes.length === 0
    ? []
    : [`Códigos de ARCA: ${codes.map((tipo) => `${tipo}, ${lowerFirst(arcaVoucherName(tipo))}`).join('; ')}.`];
}

/** Siempre: sin esto, el total se lee como todo lo comprado. */
function importedOnly(lastDate: string | undefined, environment: ArcliEnvironment): string {
  if (lastDate !== undefined) {
    return `Son los que importaste de ARCA, hasta el ${formatArgentineDate(lastDate)}: puede haber otros.`;
  }

  return environment === 'produccion'
    ? 'Todavía no importaste recibidos: en Mis Comprobantes de ARCA entrá a Recibidos, bajá el CSV e importalo con `arcli comprobantes importar <archivo>`.'
    : 'Los recibidos se importan en producción, con `arcli comprobantes importar <archivo> --produccion`. Para verlos, sumá `--produccion`.';
}

/** `file`: el archivo que se escribió. */
export function formatReceivedVouchersAsText(
  { lastDate, periodo, records, tipo, totales }: ReceivedVouchers,
  { environment, file }: { readonly environment: ArcliEnvironment; readonly file?: string },
): string {
  const where = file === undefined ? undefined : displayPath(file);
  const range = formatRange(periodo);
  const kind = tipo === undefined ? undefined : arcaVoucherName(tipo);

  if (records.length === 0) {
    const empty = `No hay comprobantes recibidos${kind ? ` de tipo ${kind}` : ''}: ${range}, ${formatEnvironmentLabel(environment)}.`;
    const written = where === undefined ? '' : `\n\nSe creó ${where}, sin comprobantes.`;

    return withLegend(noticePanel(`${empty}${written}`, 'muted'), [importedOnly(lastDate, environment)]);
  }

  const legend = [
    importedOnly(lastDate, environment),
    ...(records.some((record) => isCreditNoteType(record.tipo)) ? ['Las notas de crédito restan.'] : []),
    ...(records.some(({ monedaOriginal }) => monedaOriginal !== undefined)
      ? ['Los de moneda extranjera van en pesos, como los trae el archivo de ARCA.']
      : []),
  ];
  const summary = totalsSheet(
    [
      ['Período', range],
      ['Tipo', kind],
    ],
    { cantidad: records.length, totales },
    where,
  );

  if (where !== undefined) {
    return withLegend(summary, legend);
  }

  const title = ['Recibidos', range, formatEnvironmentLabel(environment)].join(` ${uiSymbol('separator')} `);

  return [
    listingPanel(title, formatVoucherTableLines(tableRows(records, issuerOf), 'Emisor'), {
      legend: [...codeNames(records), ...legend],
    }),
    summary,
  ].join('\n\n');
}
