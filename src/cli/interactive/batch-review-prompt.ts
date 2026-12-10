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

import { joinWithAnd } from '../../lib/text/join-with-and';
import { formatIndexRuns } from '../../modules/billing/billing.batch';
import {
  bold,
  colorize,
  scrollHint,
  scrollWindow,
  shouldUseColor,
  stripAnsi,
  uiSymbol,
  type UiSymbolName,
  visibleWidth,
} from '../../ui';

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
  /** Solo en el resultado: tuvo problemas (rechazo, PDF que no se guardo, cliente que no se guardo). */
  readonly problem?: boolean;
}

/**
 * `review`, la vista previa del lote: se sacan los que no se emiten. `result`, el resultado: solo se recorre, y la tira
 * marca los que tuvieron problemas.
 */
export type BatchReviewMode = 'result' | 'review';

export interface BatchReviewConfig {
  readonly items: readonly BatchReviewItem[];
  /** Por defecto, `review`. */
  readonly mode?: BatchReviewMode;
  /** El alto de la terminal; por defecto, el de stdout. */
  readonly rows?: number;
}

/**
 * Lo que marca la tira de cada uno, en el orden del lote: en la vista previa, si se emite; en el resultado, si tuvo
 * problemas.
 */
type Flags = readonly boolean[];

/** Lo que cambia de un modo a otro: las marcas de la tira, su texto, las teclas y como se ve el recuadro. */
interface ModeView {
  /** Las marcas posibles del actual y de los demas: para medir cuantas entran. */
  readonly currentSymbols: readonly UiSymbolName[];
  /** Las teclas propias del modo, despues de ←→ y ↑↓. */
  readonly keys: (flag: boolean) => ReadonlyArray<readonly [string, string]>;
  readonly mark: (flag: boolean, isCurrent: boolean) => string;
  readonly otherSymbols: readonly UiSymbolName[];
  readonly panelLines: (panel: string, flag: boolean) => string[];
  /** Lo que sigue a "3 de 7" en la tira. */
  readonly position: (flag: boolean, flags: Flags) => readonly string[];
}

/** El actual va en color, para encontrarlo de un vistazo en una tira larga; sin color, la forma distinta alcanza. */
const currentMark = (symbol: UiSymbolName) => colorize(bold(uiSymbol(symbol)), 'info');

function keptCountText(kept: Flags): string {
  const count = kept.filter(Boolean).length;

  if (count === 0) {
    return 'ninguno se emite';
  }

  return count === 1 ? '1 se emite' : `${count} se emiten`;
}

const MODES: Record<BatchReviewMode, ModeView> = {
  result: {
    currentSymbols: ['batchCurrent', 'batchCurrentProblem'],
    // Lo emitido ya esta emitido: no hay nada que sacar. Esc tambien cierra, sin decirlo.
    keys: () => [[uiSymbol('keyEnter'), 'salir']],
    mark: (problem, isCurrent) => {
      if (isCurrent) {
        return currentMark(problem ? 'batchCurrentProblem' : 'batchCurrent');
      }

      return problem ? colorize(uiSymbol('batchProblem'), 'danger') : uiSymbol('batchKept');
    },
    otherSymbols: ['batchKept', 'batchProblem'],
    panelLines: (panel) => panel.split('\n'),
    // "2 de 3 · tuvo problemas · 1 con problemas": el actual con problemas lo dice, para que se lea sin color.
    position: (problem, flags) => {
      const count = flags.filter(Boolean).length;

      return [...(problem ? ['tuvo problemas'] : []), count === 0 ? 'ninguno con problemas' : `${count} con problemas`];
    },
  },
  review: {
    currentSymbols: ['batchCurrent', 'batchCurrentSkipped'],
    keys: (kept) => [
      ['espacio', kept ? 'no emitir' : 'emitir'],
      [uiSymbol('keyEnter'), 'seguir'],
      ['esc', 'salir'],
    ],
    mark: (kept, isCurrent) => {
      if (isCurrent) {
        return currentMark(kept ? 'batchCurrent' : 'batchCurrentSkipped');
      }

      return kept ? uiSymbol('batchKept') : colorize(uiSymbol('batchSkipped'), 'muted');
    },
    otherSymbols: ['batchKept', 'batchSkipped'],
    // El sacado se ve atenuado; sin color, lo dice la tira.
    panelLines: (panel, kept) => (kept || !shouldUseColor() ? panel : colorize(stripAnsi(panel), 'muted')).split('\n'),
    // "3 de 7 · 6 se emiten"; si el actual se saco, tambien lo dice, para que se lea sin color.
    position: (kept, flags) => [...(kept ? [] : ['no se emite']), keptCountText(flags)],
  },
};

function positionText(view: ModeView, current: number, flags: Flags): string {
  const separator = ` ${uiSymbol('separator')} `;

  return [`${current + 1} de ${flags.length}`, ...view.position(flags[current] === true, flags)].join(separator);
}

/** Las marcas de `start` a `end`, con `…` del lado en que quedan mas. */
function marks(
  view: ModeView,
  current: number,
  flags: Flags,
  range: { readonly end: number; readonly start: number },
): string {
  const ellipsis = colorize(uiSymbol('ellipsis'), 'muted');

  return [
    ...(range.start > 0 ? [ellipsis] : []),
    ...Array.from({ length: range.end - range.start }, (_, offset) =>
      view.mark(flags[range.start + offset] === true, range.start + offset === current),
    ),
    ...(range.end < flags.length ? [ellipsis] : []),
  ].join(' ');
}

const widestOf = (symbols: readonly UiSymbolName[]) =>
  Math.max(...symbols.map((symbol) => visibleWidth(uiSymbol(symbol))));

/** Cuantas marcas entran en `width`, con los `…` de los costados si no entran todas. */
function marksThatFit(view: ModeView, total: number, width: number): number {
  const markWidth = widestOf(view.otherSymbols);
  const currentWidth = widestOf(view.currentSymbols);
  const all = (total - 1) * (markWidth + 1) + currentWidth;

  if (all <= width) {
    return total;
  }

  const ellipsis = visibleWidth(uiSymbol('ellipsis')) + 1;

  return Math.max(1, Math.floor((width - 2 * ellipsis - currentWidth) / (markWidth + 1)) + 1);
}

/**
 * La tira de abajo del recuadro: una marca por comprobante (el actual, los que se emiten y los sacados) y la posicion. Si no entra
 * junta, la posicion va en otra linea; si las marcas no entran a lo ancho, se ven las de alrededor del actual.
 */
function formatBatchStrip(view: ModeView, current: number, flags: Flags, columns: number): string[] {
  const text = positionText(view, current, flags);
  const fit = marksThatFit(view, flags.length, columns);
  const range = scrollWindow(flags.length, current, fit);
  const line = marks(view, current, flags, range);
  const together = `${line}  ${text}`;

  return visibleWidth(together) <= columns ? [together] : [line, text];
}

/** La linea de teclas; si no entra, se parte entre una tecla y otra, nunca en el medio de una. */
function keysHelp(view: ModeView, flag: boolean, scrolls: boolean, columns: number): string {
  // Los simbolos de la ayuda de teclas del tema, como en "Ver todas las columnas" y la lista de filas.
  const keys: Array<readonly [string, string]> = [
    [`${uiSymbol('moreLeft')}${uiSymbol('moreRight')}`, 'otro comprobante'],
    ...(scrolls ? [[uiSymbol('keysMove'), 'ver más'] as const] : []),
    ...view.keys(flag),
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

interface Layout {
  /** Las lineas en blanco de arriba, debajo del recuadro y debajo de la tira: lo primero que se saca si no entra. */
  readonly blanks: boolean;
  readonly errorLine: string;
  /** La linea de teclas; vacia si ni la ventana mas chica del recuadro entra con ella. */
  readonly help: string;
  /** Si la ventana lleva "↑ 3 más" y "↓ 12 más" (no, si no entran ni con una linea del recuadro). */
  readonly hints: boolean;
  readonly lines: readonly string[];
  /** Hasta donde se puede bajar con ↓: 0 si el recuadro entra entero. */
  readonly maxOffset: number;
  /** Las lineas del recuadro que se ven a la vez, si no entra entero. */
  readonly size: number;
  readonly strip: readonly string[];
}

/** Las lineas de "↑ más" y "↓ más" de la ventana. */
const HINT_LINES = 2;
/** Las tres lineas en blanco. */
const BLANK_LINES = 3;

interface Option {
  readonly blanks: boolean;
  readonly help: boolean;
}

/** Lo que se va sacando en una terminal baja, en orden: primero las lineas en blanco, despues la de teclas. */
const OPTIONS: readonly Option[] = [
  { blanks: true, help: true },
  { blanks: false, help: true },
  { blanks: false, help: false },
];
const LAST_OPTION: Option = { blanks: false, help: false };

/**
 * Como se arma la pantalla, sin pasar nunca del alto de la terminal (menos la linea del cursor): si lo dibujado pasara,
 * @inquirer no podria borrar lo que ya se desplazo y cada tecla dejaria una copia arriba. Si el recuadro no entra, se
 * ve una ventana, con "↑ 3 más" y "↓ 12 más", que se recorre con ↑/↓. En una terminal baja se sacan, en orden, las
 * lineas en blanco y la de teclas, hasta que entre el recuadro entero o una ventana de 3 lineas; si ni asi, la ventana
 * se achica hasta 1 linea y, al final, va sin los avisos de arriba y abajo. La tira y el error siempre se ven: en una
 * terminal en la que ni eso entra (menos de unas 4 lineas), se pasa del alto.
 */
function layout(
  config: BatchReviewConfig,
  state: { readonly current: number; readonly error: string | undefined; readonly flags: Flags },
): Layout {
  const { current, error, flags } = state;
  const view = MODES[config.mode ?? 'review'];
  const columns = process.stdout.columns || DEFAULT_COLUMNS;
  const rows = config.rows ?? (process.stdout.rows || DEFAULT_ROWS);
  const flag = flags[current] === true;
  const strip = formatBatchStrip(view, current, flags, columns);
  const lines = view.panelLines(config.items[current]?.panel ?? '', flag);
  const errorLine = error ? colorize(`> ${error}`, 'danger') : '';
  const always = heightOf(strip.join('\n'), columns) + (errorLine ? heightOf(errorLine, columns) : 0);
  // Una linea queda para el cursor.
  const room = rows - 1 - always;
  const panelRoom = (option: Option, scrolls: boolean) =>
    room -
    (option.blanks ? BLANK_LINES : 0) -
    (option.help ? heightOf(keysHelp(view, flag, scrolls, columns), columns) : 0);
  const whole = (option: Option): Layout => ({
    ...option,
    errorLine,
    help: option.help ? keysHelp(view, flag, false, columns) : '',
    hints: false,
    lines,
    maxOffset: 0,
    size: lines.length,
    strip,
  });
  const windowed = (option: Option, hints: boolean): Layout => {
    const size = Math.max(1, Math.min(lines.length, panelRoom(option, true) - (hints ? HINT_LINES : 0)));

    return {
      ...option,
      errorLine,
      help: option.help ? keysHelp(view, flag, true, columns) : '',
      hints,
      lines,
      maxOffset: lines.length - size,
      size,
      strip,
    };
  };

  for (const option of OPTIONS) {
    if (lines.length <= panelRoom(option, false)) {
      return whole(option);
    }

    if (panelRoom(option, true) >= MIN_PANEL_ROWS + HINT_LINES) {
      return windowed(option, true);
    }
  }

  const small = OPTIONS.find((option) => panelRoom(option, true) >= 1 + HINT_LINES);

  return small ? windowed(small, true) : windowed(LAST_OPTION, false);
}

function visiblePanel({ hints, lines, maxOffset, size }: Layout, offset: number): string[] {
  if (maxOffset === 0) {
    return [...lines];
  }

  const start = Math.min(offset, maxOffset);
  const window = lines.slice(start, start + size);

  return hints ? [scrollHint('above', start), ...window, scrollHint('below', lines.length - start - size)] : window;
}

function doneLine(kept: Flags, items: readonly BatchReviewItem[]): string {
  const chosen = items.filter((_, position) => kept[position]).map(({ index }) => index);
  // Con rangos, como "Sin procesar" del lote cortado: `#1 a #49 y #51 a #100`.
  const answer =
    chosen.length === items.length
      ? `se emiten los ${items.length}`
      : `${chosen.length === 1 ? 'se emite' : 'se emiten'} ${chosen.length} de ${items.length}: ${joinWithAnd(formatIndexRuns(chosen))}`;

  return `${colorize(uiSymbol('done'), 'success')} ${bold('Lote:')} ${colorize(answer, 'info')}`;
}

const isLeft = (key: KeypressEvent) => key.name === 'left';
const isRight = (key: KeypressEvent) => key.name === 'right';
const isEscape = (key: KeypressEvent) => key.name === 'escape';

type Status = 'cancelled' | 'done' | 'idle';

/**
 * El lote de `--cargar` en la terminal, un comprobante por vez: el recuadro del actual, abajo una tira con la posicion
 * y una linea de teclas. ←/→ pasan de uno a otro (no pasan del primero ni del ultimo) y ↑/↓ recorren un recuadro alto.
 *
 * - En la vista previa (`review`), la tira marca cuales se emiten: espacio saca el actual o lo vuelve a sumar, Enter
 *   sigue con los marcados y Esc sale sin ninguno (`false`). Devuelve el lugar en el archivo (desde 1) de los que se
 *   emiten.
 * - En el resultado (`result`), la tira marca los que tuvieron problemas y no hay nada que sacar: Enter o Esc cierran
 *   (`false`) sin dejar nada en pantalla, porque el resumen ya quedo arriba.
 *
 * Ctrl+C lo corta como a cualquier pregunta. Se abre con `reviewBatchPanels` o `showBatchResultPanels` de `prompts`,
 * como toda pregunta.
 */
export const batchReviewPrompt = createPrompt(
  (config: BatchReviewConfig, done: (value: readonly number[] | false) => void) => {
    const { items } = config;
    const isResult = config.mode === 'result';
    const [status, setStatus] = useState<Status>('idle');
    const [current, setCurrent] = useState(0);
    const [kept, setKept] = useState<Flags>(() => items.map(() => true));
    const [offset, setOffset] = useState(0);
    const [error, setError] = useState<string | undefined>(undefined);
    const flags = isResult ? items.map(({ problem }) => problem === true) : kept;

    useKeypress((key, rl) => {
      // Lo que se tipea no es una respuesta: readline no tiene que juntarlo.
      rl.clearLine(0);

      if (status !== 'idle') {
        return;
      }

      setError(undefined);

      if (isResult && (isEnterKey(key) || isEscape(key))) {
        setStatus('cancelled');
        done(false);
      } else if (isEnterKey(key)) {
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
      } else if (isSpaceKey(key) && !isResult) {
        setKept(kept.map((value, position) => (position === current ? !value : value)));
      } else if (isUpKey(key) || isDownKey(key)) {
        const { maxOffset } = layout(config, { current, error: undefined, flags });

        setOffset(Math.min(maxOffset, Math.max(0, offset + (isDownKey(key) ? 1 : -1))));
      }
    });

    if (status === 'cancelled') {
      return '';
    }

    if (status === 'done') {
      return doneLine(kept, items);
    }

    const screen = layout(config, { current, error, flags });

    const blank = screen.blanks ? [''] : [];

    return (
      [
        ...blank,
        ...visiblePanel(screen, offset),
        ...blank,
        ...screen.strip,
        ...blank,
        ...(screen.errorLine ? [screen.errorLine] : []),
        ...(screen.help ? [screen.help] : []),
      ].join('\n') + CURSOR_HIDE
    );
  },
);
