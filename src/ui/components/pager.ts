import { uiSymbol } from '../primitives/symbols';
import { colorize, visibleWidth } from '../primitives/text';

import { scrollWindow } from './scrollWindow';

export interface PagerOptions {
  /** Cómo va cada línea en `width`: por defecto, centrada. */
  readonly align?: 'center' | 'left';
  /** El actual, desde 0. */
  readonly current: number;
  /**
   * La marca de cada uno, ya dibujada (con su color), en orden: la del actual distinta de las demás, para encontrarlo
   * sin color.
   */
  readonly marks: readonly string[];
  /** Lo que dice dónde se está, en partes ("3 de 7", "6 se emiten"): van juntas con ` · ` y se parten entre una y otra. */
  readonly position: readonly string[];
  /** El ancho en el que se dibuja: el de la terminal. */
  readonly width: number;
}

/** Una línea en `width`: centrada con espacios a la izquierda (sin contar los códigos de color), sin pasarse. */
function aligned(line: string, width: number, align: 'center' | 'left'): string {
  const room = width - visibleWidth(line);

  return align === 'center' && room > 1 ? `${' '.repeat(Math.floor(room / 2))}${line}` : line;
}

/** Las partes de la posición, juntas mientras entren; la que no entra baja entera, nunca partida al medio. */
function positionLines(parts: readonly string[], width: number): string[] {
  const separator = ` ${uiSymbol('separator')} `;
  const lines: string[] = [];

  for (const part of parts) {
    const last = lines.at(-1);

    if (last !== undefined && visibleWidth(`${last}${separator}${part}`) <= width) {
      lines[lines.length - 1] = `${last}${separator}${part}`;
    } else {
      lines.push(part);
    }
  }

  return lines;
}

/** Lo que queda afuera de un lado: `← 12` o `25 →` (`< 12` y `25 >` en ASCII), atenuado. */
function hiddenMark(side: 'left' | 'right', hidden: number): string {
  return colorize(
    side === 'left' ? `${uiSymbol('moreLeft')} ${hidden}` : `${hidden} ${uiSymbol('moreRight')}`,
    'muted',
  );
}

/** Cuántas marcas entran en `width`, con lo que queda afuera a los costados (`← 12`, `25 →`) si no entran todas. */
function marksThatFit(marks: readonly string[], current: number, width: number): number {
  const currentWidth = visibleWidth(marks[current] ?? '');
  const markWidth = Math.max(0, ...marks.filter((_, index) => index !== current).map((mark) => visibleWidth(mark)));
  const all = (marks.length - 1) * (markWidth + 1) + currentWidth;

  if (all <= width) {
    return marks.length;
  }

  // Con la cantidad más larga posible, para que no cambie cuántas entran al moverse.
  const side = visibleWidth(hiddenMark('right', marks.length)) + 1;

  return Math.max(1, Math.floor((width - 2 * side - currentWidth) / (markWidth + 1)) + 1);
}

/**
 * Un paginador de una lista que se ve de a uno: arriba, dónde se está ("3 de 7 · 6 se emiten"); debajo, una marca por
 * elemento, con el actual distinto. Si las marcas no entran a lo ancho, se ven las de alrededor del actual y a cada
 * costado cuántas quedan afuera (`← 12`, `25 →`), como lo que queda afuera a los costados en el resto de ARCLI. Cada línea va centrada en `width` (o a la izquierda), y ninguna pasa del ancho salvo una
 * parte de la posición que sola ya no entra.
 *
 * Va arriba de lo que se pagina: así queda en el mismo lugar aunque lo de abajo cambie de alto.
 */
export function pager(options: PagerOptions): string[] {
  const { current, marks, width } = options;
  const align = options.align ?? 'center';
  const fit = marksThatFit(marks, current, width);
  const range = scrollWindow(marks.length, current, fit);
  const strip = [
    ...(range.start > 0 ? [hiddenMark('left', range.start)] : []),
    ...marks.slice(range.start, range.end),
    ...(range.end < marks.length ? [hiddenMark('right', marks.length - range.end)] : []),
  ].join(' ');

  return [...positionLines(options.position, width), strip].map((line) => aligned(line, width, align));
}
