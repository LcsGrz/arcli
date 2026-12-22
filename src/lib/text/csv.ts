/** Una fila: sus celdas y en qué línea del archivo está, desde 1. */
export interface CsvRow {
  readonly cells: readonly string[];
  readonly line: number;
}

/**
 * Una celda con el `;` que la separa de la anterior. Entre comillas solo si las comillas la abren y la cierran: unas en
 * el medio de un nombre (`BAR "EL SOL"`) son parte del dato, y una sin cerrar no se come las celdas que siguen.
 */
const CELL = /;(?:"((?:[^"]|"")*)"(?=;|$)|([^;]*))/g;

function readCells(line: string): string[] {
  // Con un `;` adelante, la primera celda es como las demás.
  return [...`;${line}`.matchAll(CELL)].map(([, quoted, plain = '']) => quoted?.replaceAll('""', '"') ?? plain);
}

/**
 * Un CSV separado por `;`, con o sin BOM y con saltos LF o CRLF. Una línea en blanco no es una fila. Una celda no puede
 * tener un salto de línea: una fila mal escrita no arrastra a las que siguen.
 */
export function readCsv(text: string): CsvRow[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .flatMap((line, index) => (line === '' ? [] : [{ cells: readCells(line), line: index + 1 }]));
}
