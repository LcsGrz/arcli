import { formatArgentineDate, toArgentineDay } from '../../lib/dates/argentine-date-time';
import { InputValidationError } from '../../lib/errors/app-error';
import { type SheetCell, writeXlsx } from '../../lib/files/xlsx';
import { formatArgentineNumber } from '../../lib/numbers/argentine-amount';
import { writeCsv } from '../../lib/text/csv';
import { fromCents } from '../vouchers/voucher-record.values';
import type { VoucherDateRange } from '../vouchers/voucher-series';

/*
 * El archivo de `--exportar`, igual en todos los comandos que lo tienen: el formato sale de la extensión, el `.json` es
 * el del `--json` del comando, y el `.xlsx` y el `.csv` tienen las mismas columnas: una sola lista, con el tipo de cada
 * celda, que cada formato escribe a su manera.
 */

const EXPORT_FORMATS = ['csv', 'json', 'xlsx'] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** El formato, por la extensión del archivo. */
export function exportFormatOf(path: string): ExportFormat {
  const format = EXPORT_FORMATS.find((extension) => path.toLowerCase().endsWith(`.${extension}`));

  if (!format) {
    throw new InputValidationError(`\`--exportar\` "${path}" tiene que terminar en .xlsx, .csv o .json.`);
  }

  return format;
}

/** El nombre que propone el asistente: qué es y de qué días. */
export function exportFileName(name: string, { desde, hasta }: VoucherDateRange, format: ExportFormat): string {
  return `${name}-${desde}${desde === hasta ? '' : `-a-${hasta}`}.${format}`;
}

// --- Celdas -----------------------------------------------------------------------------------------------------------

/** Una celda con su tipo. Lo que no está no va: una celda vacía no es un cero. */
export type ExportCell =
  | { readonly cents: number; readonly kind: 'amount' }
  | { readonly date: string; readonly kind: 'date' }
  | { readonly kind: 'number' | 'percentage'; readonly value: number }
  | { readonly kind: 'text'; readonly text: string };

type Optional<T> = T | undefined;

export const amountCell = (cents: Optional<number>): Optional<ExportCell> =>
  cents === undefined ? undefined : { cents, kind: 'amount' };

/** Un día (`2026-11-28`) o un instante en ISO, que va con su día en Argentina. */
export const dateCell = (date: Optional<string>): Optional<ExportCell> =>
  date === undefined ? undefined : { date, kind: 'date' };

/** Una cantidad, un punto de venta, una cotización. */
export const numberCell = (value: Optional<number>): Optional<ExportCell> =>
  value === undefined ? undefined : { kind: 'number', value };

/** `5.71` es 5,71 %. */
export const percentageCell = (value: number): ExportCell => ({ kind: 'percentage', value });

export const textCell = (text: Optional<string>): Optional<ExportCell> => (text ? { kind: 'text', text } : undefined);

/** El número de un documento; sin identificar (0) no tiene. */
export const documentNumber = (text: string | undefined): number | undefined => Number(text ?? 0) || undefined;

/** Un documento, igual en todos: texto, sin guiones ni puntos. Un ID impositivo del exterior va como está. */
export const documentCell = (document: Optional<number | string>): Optional<ExportCell> =>
  textCell(document === undefined ? undefined : String(document));

export type ExportColumn<R> = readonly [title: string, cell: (record: R) => Optional<ExportCell>];

// --- CSV --------------------------------------------------------------------------------------------------------------

/**
 * Como lo lee una planilla en español: un importe es `-1210,00`, sin separador de miles. Un texto que empieza como una
 * fórmula va con un apóstrofo adelante, para que la planilla no la ejecute. Las comillas del CSV no alcanzan: las saca
 * antes de mirar el primer carácter.
 */
function csvCell(cell: Optional<ExportCell>): string {
  switch (cell?.kind) {
    case undefined:
      return '';
    case 'amount':
      return fromCents(cell.cents).toFixed(2).replace('.', ',');
    case 'date':
      return formatArgentineDate(cell.date);
    case 'number':
      return String(cell.value).replace('.', ',');
    case 'percentage':
      return formatArgentineNumber(cell.value);
    case 'text':
      return /^[=+\-@\t\r]/.test(cell.text) ? `'${cell.text}` : cell.text;
  }
}

// --- Excel ------------------------------------------------------------------------------------------------------------

/** Un texto va como está: en un Excel es un texto aunque empiece con `=`. */
function sheetCell(cell: Optional<ExportCell>): Optional<SheetCell> {
  switch (cell?.kind) {
    case 'amount':
      return { kind: 'amount', value: fromCents(cell.cents) };
    case 'date': {
      const day = toArgentineDay(cell.date);

      return day === undefined ? { kind: 'text', text: cell.date } : { day, kind: 'date' };
    }
    case 'percentage':
      return { kind: 'percentage', value: cell.value / 100 };
    case 'number':
    case 'text':
    case undefined:
      return cell;
  }
}

// --- El archivo -------------------------------------------------------------------------------------------------------

/** Lo que se exporta, en cada formato: solo se arma el que se pide. */
export interface ExportContent {
  readonly csv: () => string;
  readonly json: () => object;
  readonly xlsx: () => Uint8Array;
}

/** Una lista: una fila por registro, con el título de cada columna arriba. `name` es el de la hoja del Excel. */
export function listFile<R>(
  name: string,
  columns: ReadonlyArray<ExportColumn<R>>,
  records: () => readonly R[],
  json: () => object,
): ExportContent {
  const titles = columns.map(([title]) => title);
  const rows = <C>(write: (cell: Optional<ExportCell>) => C) =>
    records().map((record) => columns.map(([, cell]) => write(cell(record))));

  return {
    csv: () => writeCsv([titles, ...rows(csvCell)]),
    json,
    xlsx: () => writeXlsx(name, titles, rows(sheetCell)),
  };
}
