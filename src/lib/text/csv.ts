/** Una fila: sus celdas y en qué línea del archivo está, desde 1. */
export interface CsvRow {
  readonly cells: readonly string[];
  readonly line: number;
}

export type CsvSeparator = ',' | ';';

/**
 * Una celda con el separador que la separa de la anterior. Entre comillas solo si las comillas la abren y la cierran:
 * unas en el medio de un nombre (`BAR "EL SOL"`) son parte del dato, y una sin cerrar no se come las celdas que siguen.
 */
const CELLS: Readonly<Record<CsvSeparator, RegExp>> = {
  ',': /,(?:"((?:[^"]|"")*)"(?=,|$)|([^,]*))/g,
  ';': /;(?:"((?:[^"]|"")*)"(?=;|$)|([^;]*))/g,
};

function readCells(line: string, separator: CsvSeparator): string[] {
  // Con un separador adelante, la primera celda es como las demás.
  return [...`${separator}${line}`.matchAll(CELLS[separator])].map(
    ([, quoted, plain = '']) => quoted?.replaceAll('""', '"') ?? plain,
  );
}

/**
 * Un CSV, por defecto separado por `;`, con o sin BOM y con saltos LF o CRLF. Una línea en blanco no es una fila. Una celda no puede
 * tener un salto de línea: una fila mal escrita no arrastra a las que siguen.
 */
export function readCsv(text: string, separator: CsvSeparator = ';'): CsvRow[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .flatMap((line, index) => (line === '' ? [] : [{ cells: readCells(line, separator), line: index + 1 }]));
}

/** Un Excel (`.xlsx`) y un ZIP empiezan con los mismos bytes. */
export function isZip(content: Uint8Array): boolean {
  return [0x50, 0x4b, 0x03, 0x04].every((byte, index) => content[index] === byte);
}

/** El texto de un CSV: UTF-8 o, si no lo es, la codificación con que lo guarda Excel en un Windows en español. */
export function decodeCsv(content: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    return new TextDecoder('windows-1252').decode(content);
  }
}

/** Entre comillas si tiene el separador, comillas o un salto de línea. */
function csvCell(cell: string): string {
  return /[;"\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

/** Con BOM, para que Excel lea las tildes, y `;` entre columnas, que es lo que separa un Excel en español. */
export function writeCsv(rows: ReadonlyArray<readonly string[]>): string {
  return `\uFEFF${rows.map((cells) => `${cells.map(csvCell).join(';')}\r\n`).join('')}`;
}
