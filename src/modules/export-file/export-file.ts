import { InputValidationError } from '../../lib/errors/app-error';
import { writeCsv } from '../../lib/text/csv';
import { fromCents } from '../vouchers/voucher-record.values';
import type { VoucherDateRange } from '../vouchers/voucher-series';

/*
 * El archivo de `--exportar`, igual en todos los comandos que lo tienen: el formato sale de la extensión, el `.json` es
 * el del `--json` del comando y el `.csv` se abre en un Excel en español.
 */

export type ExportFormat = 'csv' | 'json';

/** El formato, por la extensión del archivo. */
export function exportFormatOf(path: string): ExportFormat {
  const extension = /\.(csv|json)$/i.exec(path)?.[1]?.toLowerCase();

  if (extension !== 'csv' && extension !== 'json') {
    throw new InputValidationError(`\`--exportar\` "${path}" tiene que terminar en .csv o .json.`);
  }

  return extension;
}

/** El nombre que propone el asistente: qué es y de qué días. */
export function exportFileName(name: string, { desde, hasta }: VoucherDateRange, format: ExportFormat): string {
  return `${name}-${desde}${desde === hasta ? '' : `-a-${hasta}`}.${format}`;
}

/** Lo que se exporta, en cada formato: solo se arma el que se pide. */
export interface ExportContent {
  readonly csv: () => string;
  readonly json: () => object;
}

// --- CSV --------------------------------------------------------------------------------------------------------------

/** Un importe como lo lee una planilla en español: `-1210,00`, sin separador de miles. */
export function csvAmount(cents: number | undefined): string {
  return cents === undefined ? '' : fromCents(cents).toFixed(2).replace('.', ',');
}

/**
 * Un texto de afuera (el nombre de un cliente, su ID, una nota): si empieza como una fórmula, con un apóstrofo adelante,
 * para que la planilla no la ejecute. Las comillas del CSV no alcanzan: las saca antes de mirar el primer carácter.
 */
export function csvText(text = ''): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** El número de un documento; sin identificar (0) no tiene. */
export const documentNumber = (text: string | undefined): number | undefined => Number(text ?? 0) || undefined;

/** Un documento, igual en todos los CSV: sin guiones ni puntos. Un ID impositivo del exterior va como está. */
export const csvDocument = (document: number | string | undefined): string => csvText(String(document ?? ''));

export type CsvColumn<R> = readonly [title: string, cell: (record: R) => string];

/** Una fila por registro, con el título de cada columna arriba. */
export function toCsv<R>(columns: ReadonlyArray<CsvColumn<R>>, records: readonly R[]): string {
  return writeCsv([
    columns.map(([title]) => title),
    ...records.map((record) => columns.map(([, cell]) => cell(record))),
  ]);
}
