import { inflateSync } from 'node:zlib';

import { ARCA_MARKS } from '../arca.js';

/** Un renglón de texto del PDF terminado. Las posiciones, en puntos desde arriba a la izquierda. */
export interface PdfText {
  readonly color: string;
  /** Página, desde 1. */
  readonly page: number;
  readonly size: number;
  readonly text: string;
  readonly width: number;
  readonly x: number;
  /** La línea de base. */
  readonly y: number;
}

interface PdfRect {
  readonly color: string;
  readonly height: number;
  readonly page: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

/** Una línea suelta (los rectángulos no cuentan). */
interface PdfLine {
  readonly from: { readonly x: number; readonly y: number };
  readonly page: number;
  readonly to: { readonly x: number; readonly y: number };
}

interface PdfFont {
  readonly toUnicode: ReadonlyMap<string, string>;
  readonly widths: readonly number[];
}

export interface ReadPdf {
  /** Los recuadros: rectángulos con el borde trazado. */
  readonly boxes: readonly Omit<PdfRect, 'color'>[];
  readonly lines: readonly PdfLine[];
  readonly pages: number;
  /** Los rectángulos rellenos. */
  readonly rects: readonly PdfRect[];
  readonly texts: readonly PdfText[];
}

/** Lo que sale en vez de un carácter que la fuente no tiene: el recuadro que dibuja el PDF. */
export const MISSING_GLYPH = '□';

function group(match: RegExpExecArray | null, what: string): string {
  if (match?.[1] === undefined) {
    throw new Error(`El PDF no tiene ${what}.`);
  }

  return match[1];
}

/** Los objetos del archivo: su diccionario y, si es un stream, su contenido descomprimido. */
function readObjects(pdf: Buffer): (id: string) => { readonly content: string; readonly dictionary: string } {
  const source = pdf.toString('latin1');

  return (id) => {
    const start = source.indexOf(`\n${id} 0 obj\n`) + `\n${id} 0 obj\n`.length;
    const end = source.indexOf('\nendobj', start);
    const stream = source.indexOf('stream\n', start);

    if (stream === -1 || stream > end) {
      return { content: '', dictionary: source.slice(start, end) };
    }

    const dictionary = source.slice(start, stream);
    const from = stream + 'stream\n'.length;
    const bytes = pdf.subarray(from, from + Number(group(/\/Length (\d+)/.exec(dictionary), 'el largo del stream')));

    return { content: inflateSync(bytes).toString('latin1'), dictionary };
  };
}

function readFont(object: ReturnType<typeof readObjects>, id: string): PdfFont {
  const { dictionary } = object(id);
  const cmap = object(group(/\/ToUnicode (\d+)/.exec(dictionary), 'ToUnicode')).content;
  const descendant = object(group(/\/DescendantFonts \[(\d+)/.exec(dictionary), 'la fuente')).dictionary;
  const toUnicode = new Map<string, string>();

  for (const [, first = '', list = ''] of cmap.matchAll(/<([\da-f]{4})> <[\da-f]{4}> \[(.*)\]/g)) {
    [...list.matchAll(/<([^>]*)>/g)].forEach(([, units = ''], index) => {
      const code = (Number.parseInt(first, 16) + index).toString(16).padStart(4, '0');
      const text = String.fromCharCode(...units.split(' ').map((unit) => Number.parseInt(unit, 16)));

      toUnicode.set(code, code === '0000' ? MISSING_GLYPH : text);
    });
  }

  return {
    toUnicode,
    widths: group(/\/W \[0 \[([^\]]*)\]/.exec(descendant), 'los anchos')
      .split(' ')
      .map(Number),
  };
}

/**
 * Lee el texto, las líneas y los rectángulos (rellenos o con borde) de un PDF ya terminado, con su lugar. Es lo que ve quien lo
 * abre: no lo que se le pidió a PDFKit, que puede cortarlo. Solo entiende lo que escribe PDFKit (un operador por línea
 * y fuentes incrustadas): no es un lector de PDF general.
 */
export function readPdf(pdf: Buffer): ReadPdf {
  const object = readObjects(pdf);
  const pageIds = [...pdf.toString('latin1').matchAll(/\n(\d+) 0 obj\n<<\n\/Type \/Page\n/g)].map(([, id = '']) => id);
  const texts: PdfText[] = [];
  const boxes: Omit<PdfRect, 'color'>[] = [];
  const rects: PdfRect[] = [];
  const lines: PdfLine[] = [];

  pageIds.forEach((id, index) => {
    const page = index + 1;
    const { dictionary } = object(id);
    const pageHeight = Number(group(/\/MediaBox \[0 0 \S+ (\S+)\]/.exec(dictionary), 'el tamaño de la página'));
    const resources = object(group(/\/Resources (\d+)/.exec(dictionary), 'los recursos')).dictionary;
    const fonts = new Map(
      [...resources.matchAll(/\/(F\d+) (\d+) 0 R/g)].map(([, name = '', font = '']) => [name, readFont(object, font)]),
    );
    const saved: string[] = [];
    let color = '0 0 0';
    let from = { x: 0, y: 0 };
    let pending: Omit<PdfRect, 'color'>[] = [];
    let font: PdfFont | undefined;
    let size = 0;
    let current: { text: string; width: number; x: number; y: number } | undefined;

    for (const operation of object(group(/\/Contents (\d+)/.exec(dictionary), 'el contenido')).content.split('\n')) {
      const parts = operation.split(' ');
      const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = parts.map(Number);

      switch (parts.at(-1) ?? '') {
        case 'q':
          saved.push(color);
          break;
        case 'Q':
          color = saved.pop() ?? color;
          break;
        case 'scn':
          color = parts.slice(0, -1).join(' ');
          break;
        case 'm':
          from = { x: a, y: b };
          break;
        case 'l':
          lines.push({ from, page, to: { x: a, y: b } });
          break;
        case 're':
          pending.push({ height: d, page, width: c, x: a, y: b });
          break;
        case 'f':
          rects.push(...pending.map((rect) => ({ ...rect, color })));
          pending = [];
          break;
        case 'S':
          boxes.push(...pending);
          pending = [];
          break;
        case 'BT':
          current = undefined;
          break;
        case 'Tm':
          current ??= { text: '', width: 0, x, y: pageHeight - y };
          break;
        case 'Tf':
          font = fonts.get((parts[0] ?? '').slice(1));
          size = Number(parts[1]);
          break;
        case 'TJ':
          for (const [, codes = '', kerning = '0'] of operation.matchAll(/<([\da-f]*)> (\S+?)(?=[\] ])/g)) {
            for (const code of codes.match(/.{4}/g) ?? []) {
              if (!font || !current) {
                throw new Error('El PDF tiene texto sin fuente o sin posición.');
              }

              current.text += font.toUnicode.get(code) ?? '';
              current.width += ((font.widths[Number.parseInt(code, 16)] ?? 0) * size) / 1000;
            }

            if (current) {
              current.width -= (Number(kerning) * size) / 1000;
            }
          }

          break;
        case 'ET':
          if (current?.text.trim()) {
            texts.push({ ...current, color, page, size });
          }

          break;
        default:
      }
    }
  });

  return { boxes, lines, pages: pageIds.length, rects, texts };
}

/** Todo el texto seguido, sin espacios ni cortes de renglón: para comprobar que no se perdió nada. */
export function squash(text: string): string {
  return text.replace(/\s+/g, '');
}

/** La matriz del QR dibujado en una página (`true` = módulo oscuro), leída de sus cuadraditos. */
export function drawnQr(pdf: ReadPdf, page: number): boolean[][] {
  const cells = pdf.rects.filter((rect) => rect.page === page && rect.color === '0 0 0' && rect.width < 2);
  const [module = 0, left, top] = [
    cells[0]?.width,
    ...(['x', 'y'] as const).map((axis) => Math.min(...cells.map((cell) => cell[axis]))),
  ];
  const side = cells.length === 0 ? 0 : Math.round(ARCA_MARKS.qr / module);
  const matrix = Array.from({ length: side }, () => Array<boolean>(side).fill(false));

  for (const cell of cells) {
    const row = matrix[Math.round((cell.y - (top ?? 0)) / module)];

    if (row) {
      row[Math.round((cell.x - (left ?? 0)) / module)] = true;
    }
  }

  return matrix;
}
