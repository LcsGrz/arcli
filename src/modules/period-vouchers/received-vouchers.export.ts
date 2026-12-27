import { type ExportColumn, type ExportContent, listFile, textCell } from '../export-file/export-file';

import {
  type Counterpart,
  orNull,
  type PeriodVouchersOwner,
  serializeRecord,
  serializeTotals,
  voucherColumns,
} from './period-vouchers.export';
import type { ListedReceived, ReceivedVouchers } from './received-vouchers';

/* El `--json`, el `.json`, el `.csv` y el `.xlsx` de `arcli comprobantes --recibidos`: como los de lo emitido, con el emisor. */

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

const COLUMNS: ReadonlyArray<ExportColumn<ListedReceived>> = [
  ...voucherColumns('Emisor', issuerOf),
  ['Moneda original', ({ monedaOriginal }) => textCell(monedaOriginal)],
];

/** Lo que lleva el archivo de `--exportar`. */
export const receivedVouchersFile = (result: ReceivedVouchers, owner: PeriodVouchersOwner): ExportContent =>
  listFile(
    'Recibidos',
    COLUMNS,
    () => result.records,
    () => serializeReceivedVouchers(result, owner),
  );
