import { renderJson } from '../../ui/primitives';

import {
  type Counterpart,
  type CsvColumn,
  type ExportFormat,
  orNull,
  type PeriodVouchersOwner,
  serializeRecord,
  serializeTotals,
  toCsv,
  voucherColumns,
} from './period-vouchers.export';
import type { ListedReceived, ReceivedVouchers } from './received-vouchers';

/* El `--json`, el `.json` y el `.csv` de `arcli comprobantes --recibidos`: como los de lo emitido, con el emisor. */

const issuerOf = (record: ListedReceived): Counterpart => ({
  documento: Number(record.emisorNumeroDocumento),
  nombre: record.emisorNombre,
  tipoDocumento: record.emisorTipoDocumento,
});

/** `recibidos` va siempre: el archivo suelto tiene que decir que no es lo facturado. */
export function serializeReceivedVouchers(
  { lastDate, periodo, records, tipo, totales }: ReceivedVouchers,
  { cuit, environment }: PeriodVouchersOwner,
) {
  return {
    comprobantes: records.map((record) => ({
      ...serializeRecord(record, 'emisor', issuerOf(record)),
      monedaOriginal: orNull(record.monedaOriginal),
    })),
    cuit,
    entorno: environment,
    filtros: { tipoArca: orNull(tipo) },
    periodo: { desde: periodo.desde, hasta: periodo.hasta },
    recibidos: true,
    totales: serializeTotals(totales),
    ultimoImportado: orNull(lastDate),
  };
}

const CSV_COLUMNS: ReadonlyArray<CsvColumn<ListedReceived>> = [
  ...voucherColumns('Emisor', issuerOf),
  ['Moneda original', ({ monedaOriginal }) => monedaOriginal ?? ''],
];

/** Lo que lleva el archivo de `--exportar`. */
export const receivedVouchersFile = (
  format: ExportFormat,
  result: ReceivedVouchers,
  owner: PeriodVouchersOwner,
): string =>
  format === 'csv' ? toCsv(CSV_COLUMNS, result.records) : `${renderJson(serializeReceivedVouchers(result, owner))}\n`;
