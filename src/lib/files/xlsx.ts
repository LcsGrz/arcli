import { diffArcaDatesInDays } from '../dates/arca-date';
import { formatArgentineNumber } from '../numbers/argentine-amount';
import { escapeMarkup } from '../text/escape-markup';

import { writeZip } from './zip';

/*
 * Un Excel (`.xlsx`) de una sola hoja: un ZIP con unos pocos XML (ECMA-376, SpreadsheetML). Los títulos van arriba, en
 * negrita, fijos y con filtro.
 */

/** Una celda con su tipo; vacía, no va. */
export type SheetCell =
  | { readonly day: string; readonly kind: 'date' }
  | { readonly kind: 'amount' | 'number' | 'percentage'; readonly value: number }
  | { readonly kind: 'text'; readonly text: string };

/** El formato de cada tipo: su lugar en `cellXfs`. Un texto es `@`: si se edita un CUIT, no pasa a número. */
const STYLES = { amount: 2, date: 3, number: 0, percentage: 4, text: 1, title: 5 } as const;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const xf = (numberFormat: number, font = 0) =>
  `<xf numFmtId="${numberFormat}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`;

/** Los formatos propios van desde el 164; los demás son de Excel: 0 general, 4 `#,##0.00`, 10 `0.00%` y 49 texto. */
const STYLES_XML = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">${[xf(0), xf(49), xf(4), xf(164), xf(10), xf(49, 1)].join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const CONTENT_TYPES_XML = `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CONTENT_TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${CONTENT_TYPE}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${CONTENT_TYPE}.styles+xml"/></Types>`;

const relationshipsXml = (...targets: ReadonlyArray<readonly [type: string, target: string]>) =>
  `${XML}<Relationships xmlns="${PACKAGE}/relationships">${targets
    .map(
      ([type, target], index) =>
        `<Relationship Id="rId${index + 1}" Type="${RELATIONSHIPS}/${type}" Target="${target}"/>`,
    )
    .join('')}</Relationships>`;

/** Los que XML 1.0 no admite ni escapados: con uno, Excel dice que el archivo está dañado. */
// eslint-disable-next-line no-control-regex -- son justo los que hay que sacar.
const NOT_IN_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

/** `0` es `A` y `26` es `AA`. */
const columnName = (index: number): string =>
  (index < 26 ? '' : columnName(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

/** El día como lo cuenta Excel, desde el 30/12/1899 (vale desde el 1/3/1900). Entre días, sin hora ni zona. */
const daySerial = (day: string) => diffArcaDatesInDays('18991230', day);

const textXml = (reference: string, text: string, style: number) =>
  `<c r="${reference}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeMarkup(text.replace(NOT_IN_XML, ''))}</t></is></c>`;

function cellXml(reference: string, cell: SheetCell): string {
  if (cell.kind === 'text') {
    return textXml(reference, cell.text, STYLES.text);
  }

  const value = cell.kind === 'date' ? daySerial(cell.day) : cell.value;

  return `<c r="${reference}" s="${STYLES[cell.kind]}"><v>${value}</v></c>`;
}

/** Cuántos caracteres ocupa, más o menos. */
function cellLength(cell: SheetCell | undefined): number {
  if (!cell) {
    return 0;
  }

  if (cell.kind === 'text') {
    return cell.text.length;
  }

  return cell.kind === 'date' ? 'dd/mm/aaaa'.length : formatArgentineNumber(cell.value).length + ',00'.length;
}

const MAX_WIDTH = 60;
/** Lo que ocupa el botón del filtro al lado del título. */
const FILTER_BUTTON = 3;

function sheetXml(titles: readonly string[], rows: ReadonlyArray<ReadonlyArray<SheetCell | undefined>>): string {
  const all = `A1:${columnName(titles.length - 1)}${rows.length + 1}`;
  const columns = titles.map((title, index) => {
    const longest = rows.reduce(
      (length, row) => Math.max(length, cellLength(row[index]) + 1),
      title.length + FILTER_BUTTON,
    );

    return `<col min="${index + 1}" max="${index + 1}" width="${Math.min(longest, MAX_WIDTH)}" customWidth="1"/>`;
  });
  const lines = [
    titles.map((title, index) => textXml(`${columnName(index)}1`, title, STYLES.title)),
    ...rows.map((row, line) =>
      row.map((cell, index) => (cell ? cellXml(`${columnName(index)}${line + 2}`, cell) : '')),
    ),
  ].map((cells, line) => `<row r="${line + 1}">${cells.join('')}</row>`);

  // `ignoredErrors`: sin el triángulo verde que ofrece pasar a número un CUIT o un CAE.
  return `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns.join('')}</cols><sheetData>${lines.join('')}</sheetData><autoFilter ref="${all}"/><ignoredErrors><ignoredError sqref="${all}" numberStoredAsText="1"/></ignoredErrors></worksheet>`;
}

/** El archivo, con una fila por cada una de `rows`. `name`, el de la hoja: hasta 31 letras, sin signos. */
export function writeXlsx(
  name: string,
  titles: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<SheetCell | undefined>>,
): Buffer {
  return writeZip([
    ['[Content_Types].xml', CONTENT_TYPES_XML],
    ['_rels/.rels', relationshipsXml(['officeDocument', 'xl/workbook.xml'])],
    [
      'xl/workbook.xml',
      `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ],
    ['xl/_rels/workbook.xml.rels', relationshipsXml(['worksheet', 'worksheets/sheet1.xml'], ['styles', 'styles.xml'])],
    ['xl/styles.xml', STYLES_XML],
    ['xl/worksheets/sheet1.xml', sheetXml(titles, rows)],
  ]);
}
