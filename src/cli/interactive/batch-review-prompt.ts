import {
  createPrompt,
  isDownKey,
  isEnterKey,
  isSpaceKey,
  isUpKey,
  type KeypressEvent,
  useKeypress,
  useState,
} from '@inquirer/core';

import { bold, colorize, scrollHint, scrollWindow, shouldUseColor, stripAnsi, uiSymbol, visibleWidth } from '../../ui';

/** Oculta el cursor de la terminal mientras se ve el lote; @inquirer lo vuelve a mostrar al cerrarlo. */
const CURSOR_HIDE = '\u001B[?25l';

/**
 * Enter sin ninguno marcado: no hay nada que preguntar.
 *
 * @internal Exportado para los tests.
 */
export const NOTHING_MARKED = 'Marcá al menos uno para emitir.';

/** Lo minimo del recuadro que se ve aunque la terminal sea muy baja: lo demas se recorre con ↑/↓. */
const MIN_PANEL_ROWS = 3;
/** Una terminal sin alto conocido (tests, CI). */
const DEFAULT_ROWS = 24;
const DEFAULT_COLUMNS = 80;

export interface BatchReviewItem {
  /** Su lugar en el archivo, desde 1. */
  readonly index: number;
  /** El recuadro del comprobante, ya dibujado (`formatBillingOutputs`), con su "· 3 de 7" en el titulo. */
  readonly panel: string;
}

export interface BatchReviewConfig {
  readonly items: readonly BatchReviewItem[];
  /** El alto de la terminal; por defecto, el de stdout. */
  readonly rows?: number;
}

/** Que se emite de cada uno, en el orden del lote. */
type Kept = readonly boolean[];

function countText(kept: Kept): string {
  const count = kept.filter(Boolean).length;

  if (count === 0) {
    return 'ninguno se emite';
  }

  return count === 1 ? '1 se emite' : `${count} se emiten`;
}

/** "3 de 7 · 6 se emiten"; si el actual se saco, tambien lo dice, para que se lea sin color. */
function positionText(current: number, kept: Kept): string {
  const separator = ` ${uiSymbol('separator')} `;

  return [`${current + 1} de ${kept.length}`, ...(kept[current] ? [] : ['no se emite']), countText(kept)].join(
    separator,
  );
}

function mark(index: number, current: number, kept: Kept): string {
  if (index === current) {
    return bold(uiSymbol(kept[index] ? 'batchCurrent' : 'batchCurrentSkipped'));
  }

  return kept[index] ? uiSymbol('batchKept') : colorize(uiSymbol('batchSkipped'), 'muted');
}

/** Las marcas de `start` a `end`, con `…` del lado en que quedan mas. */
function marks(current: number, kept: Kept, range: { readonly end: number; readonly start: number }): string {
  const ellipsis = colorize(uiSymbol('ellipsis'), 'muted');

  return [
    ...(range.start > 0 ? [ellipsis] : []),
    ...Array.from({ length: range.end - range.start }, (_, offset) => mark(range.start + offset, current, kept)),
    ...(range.end < kept.length ? [ellipsis] : []),
  ].join(' ');
}

/** Cuantas marcas entran en `width`, con los `…` de los costados si no entran todas. */
function marksThatFit(total: number, width: number): number {
  const markWidth = Math.max(visibleWidth(uiSymbol('batchKept')), visibleWidth(uiSymbol('batchSkipped')));
  const currentWidth = visibleWidth(uiSymbol('batchCurrent'));
  const all = (total - 1) * (markWidth + 1) + currentWidth;

  if (all <= width) {
    return total;
  }

  const ellipsis = visibleWidth(uiSymbol('ellipsis')) + 1;

  return Math.max(1, Math.floor((width - 2 * ellipsis - currentWidth) / (markWidth + 1)) + 1);
}

/**
 * La tira de arriba: una marca por comprobante (el actual, los que se emiten y los sacados) y la posicion. Si no entra
 * junta, la posicion va en otra linea; si las marcas no entran a lo ancho, se ven las de alrededor del actual.
 */
function formatBatchStrip(current: number, kept: Kept, columns: number): string[] {
  const text = positionText(current, kept);
  const fit = marksThatFit(kept.length, columns);
  const range = scrollWindow(kept.length, current, fit);
  const line = marks(current, kept, range);
  const together = `${line}  ${text}`;

  return visibleWidth(together) <= columns ? [together] : [line, text];
}

/** La linea de teclas; si no entra, se parte entre una tecla y otra, nunca en el medio de una. */
function keysHelp(kept: boolean, scrolls: boolean, columns: number): string {
  const keys: Array<readonly [string, string]> = [
    [`${uiSymbol('moreLeft')}/${uiSymbol('moreRight')}`, 'otro comprobante'],
    ...(scrolls ? [[`${uiSymbol('moreAbove')}/${uiSymbol('moreBelow')}`, 'ver más'] as const] : []),
    ['espacio', kept ? 'no emitir' : 'emitir'],
    ['enter', 'seguir'],
    ['esc', 'salir'],
  ];

  const separator = colorize(` ${uiSymbol('separator')} `, 'muted');
  const lines: string[] = [];

  for (const [key, action] of keys) {
    const entry = `${bold(key)} ${colorize(action, 'muted')}`;
    const last = lines.at(-1);

    if (last !== undefined && visibleWidth(`${last}${separator}${entry}`) <= columns) {
      lines[lines.length - 1] = `${last}${separator}${entry}`;
    } else {
      lines.push(entry);
    }
  }

  return lines.join('\n');
}

/** Cuantas lineas ocupa `text` en una terminal de `columns`. */
function heightOf(text: string, columns: number): number {
  return text.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(visibleWidth(line) / columns)), 0);
}

/** El sacado se ve atenuado; sin color, lo dice la tira. */
function panelLines(panel: string, kept: boolean): string[] {
  return (kept || !shouldUseColor() ? panel : colorize(stripAnsi(panel), 'muted')).split('\n');
}

interface Layout {
  readonly errorLine: string;
  readonly help: string;
  readonly lines: readonly string[];
  /** Hasta donde se puede bajar con ↓: 0 si el recuadro entra entero. */
  readonly maxOffset: number;
  /** Las lineas del recuadro que se ven a la vez, si no entra entero. */
  readonly size: number;
  readonly strip: readonly string[];
}

/**
 * Como se arma la pantalla. Si el recuadro es mas alto que la terminal, @inquirer no puede borrar lo que ya se
 * desplazo y cada tecla dejaria una copia arriba: se ve una ventana del recuadro, con "↑ 3 más" y "↓ 12 más", que se
 * recorre con ↑/↓.
 */
function layout(
  config: BatchReviewConfig,
  state: { readonly current: number; readonly error: string | undefined; readonly kept: Kept },
): Layout {
  const { current, error, kept } = state;
  const columns = process.stdout.columns || DEFAULT_COLUMNS;
  const rows = config.rows ?? (process.stdout.rows || DEFAULT_ROWS);
  const isKept = kept[current] === true;
  const strip = formatBatchStrip(current, kept, columns);
  const lines = panelLines(config.items[current]?.panel ?? '', isKept);
  const errorLine = error ? colorize(`> ${error}`, 'danger') : '';
  // Lo que no es el recuadro: una linea en blanco arriba, la tira, una en blanco, otra debajo del recuadro, el error,
  // las teclas (con la de ↑/↓, la mas larga) y la del cursor.
  const fixed = 1 + strip.length + 1 + 1 + (errorLine ? 1 : 0) + heightOf(keysHelp(isKept, true, columns), columns) + 1;
  const available = Math.max(MIN_PANEL_ROWS, rows - fixed);
  const scrolls = lines.length > available;
  // Con la ventana, dos lineas son las de "↑ más" y "↓ más".
  const size = scrolls ? Math.max(MIN_PANEL_ROWS, available - 2) : lines.length;

  return {
    errorLine,
    help: keysHelp(isKept, scrolls, columns),
    lines,
    maxOffset: scrolls ? lines.length - size : 0,
    size,
    strip,
  };
}

function visiblePanel({ lines, maxOffset, size }: Layout, offset: number): string[] {
  if (maxOffset === 0) {
    return [...lines];
  }

  const start = Math.min(offset, maxOffset);

  return [
    scrollHint('above', start),
    ...lines.slice(start, start + size),
    scrollHint('below', lines.length - start - size),
  ];
}

function doneLine(kept: Kept, items: readonly BatchReviewItem[]): string {
  const chosen = items.filter((_, position) => kept[position]).map(({ index }) => `#${index}`);
  const answer =
    chosen.length === items.length
      ? `se emiten los ${items.length}`
      : `${chosen.length === 1 ? 'se emite' : 'se emiten'} ${chosen.length} de ${items.length} (${chosen.join(', ')})`;

  return `${colorize(uiSymbol('done'), 'success')} ${bold('Lote:')} ${colorize(answer, 'info')}`;
}

const isLeft = (key: KeypressEvent) => key.name === 'left';
const isRight = (key: KeypressEvent) => key.name === 'right';
const isEscape = (key: KeypressEvent) => key.name === 'escape';

type Status = 'cancelled' | 'done' | 'idle';

/**
 * El lote de `--cargar` en la terminal, un comprobante por vez: arriba una tira con la posicion y cuales se emiten,
 * el recuadro del actual y una linea de teclas. ←/→ pasan de uno a otro (no pasan del primero ni del ultimo),
 * espacio saca el actual o lo vuelve a sumar, Enter sigue con los marcados y Esc sale sin ninguno (`false`).
 * Devuelve el lugar en el archivo (desde 1) de los que se emiten. Ctrl+C lo corta como a cualquier pregunta. Se abre
 * con `reviewBatchPanels` de `prompts`, como toda pregunta.
 */
export const batchReviewPrompt = createPrompt(
  (config: BatchReviewConfig, done: (value: readonly number[] | false) => void) => {
    const { items } = config;
    const [status, setStatus] = useState<Status>('idle');
    const [current, setCurrent] = useState(0);
    const [kept, setKept] = useState<Kept>(() => items.map(() => true));
    const [offset, setOffset] = useState(0);
    const [error, setError] = useState<string | undefined>(undefined);

    useKeypress((key, rl) => {
      // Lo que se tipea no es una respuesta: readline no tiene que juntarlo.
      rl.clearLine(0);

      if (status !== 'idle') {
        return;
      }

      setError(undefined);

      if (isEnterKey(key)) {
        const chosen = items.filter((_, position) => kept[position]).map(({ index }) => index);

        if (chosen.length === 0) {
          setError(NOTHING_MARKED);
        } else {
          setStatus('done');
          done(chosen);
        }
      } else if (isEscape(key)) {
        setStatus('cancelled');
        done(false);
      } else if (isLeft(key) || isRight(key)) {
        const next = Math.min(items.length - 1, Math.max(0, current + (isRight(key) ? 1 : -1)));

        if (next !== current) {
          setCurrent(next);
          setOffset(0);
        }
      } else if (isSpaceKey(key)) {
        setKept(kept.map((value, position) => (position === current ? !value : value)));
      } else if (isUpKey(key) || isDownKey(key)) {
        const { maxOffset } = layout(config, { current, error: undefined, kept });

        setOffset(Math.min(maxOffset, Math.max(0, offset + (isDownKey(key) ? 1 : -1))));
      }
    });

    if (status === 'cancelled') {
      return '';
    }

    if (status === 'done') {
      return doneLine(kept, items);
    }

    const screen = layout(config, { current, error, kept });

    return [
      '',
      ...screen.strip,
      '',
      ...visiblePanel(screen, offset),
      '',
      ...(screen.errorLine ? [screen.errorLine] : []),
      `${screen.help}${CURSOR_HIDE}`,
    ].join('\n');
  },
);
