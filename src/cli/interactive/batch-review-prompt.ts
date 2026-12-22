import {
  createPrompt,
  isEnterKey,
  isSpaceKey,
  type KeypressEvent,
  useKeypress,
  useRef,
  useState,
} from '@inquirer/core';

import { joinWithAnd } from '../../lib/text/join-with-and';
import { formatIndexRuns } from '../../modules/billing/billing.batch';
import {
  type BatchOutcome,
  batchOutcomeMark,
  bold,
  colorize,
  pager,
  panelAreaWidth,
  shouldUseColor,
  stripAnsi,
  truncateVisible,
  uiSymbol,
  type UiSymbolName,
  type UiTextColor,
  visibleWidth,
} from '../../ui';

import { CURSOR_HIDE, scrollIntoHistory, terminalRows } from './terminal';

/**
 * Enter sin ninguno marcado: no hay nada que preguntar.
 *
 * @internal Exportado para los tests.
 */
export const NOTHING_MARKED = 'Marcá al menos uno para emitir.';

/** Una terminal sin alto conocido (tests, CI). */
const DEFAULT_COLUMNS = 80;

export interface BatchReviewItem {
  /** Su lugar en el archivo, desde 1. */
  readonly index: number;
  /** Solo en las escenas: su nombre, que va antes de "6 de 12" en el paginador. */
  readonly label?: string;
  /** El recuadro del comprobante, ya dibujado (`formatBillingOutputs`), con su "· 3 de 7" en el titulo. */
  readonly panel: string;
  /** Solo en la vista previa: el recuadro si se saca ("NO SE EMITIRÁ"); sin el, el mismo `panel`. */
  readonly skippedPanel?: string;
  /** Solo en el resultado: quedo en vista previa, en un lote que mezcla `"emitir": true` y sin el. */
  readonly pending?: boolean;
  /** Solo en el resultado: tuvo problemas (rechazo, PDF que no se guardo, cliente que no se guardo). */
  readonly problem?: boolean;
  /** Solo en el resultado: tiene avisos (salio bien, pero hay algo para leer debajo de su recuadro). */
  readonly warning?: boolean;
}

/**
 * `review`, la vista previa del lote: se sacan los que no se emiten. `result`, el resultado: solo se recorre, y la tira
 * marca como salio cada uno. `scenes`, las escenas de `arcli storybook`: solo se recorren, con su nombre en el paginador.
 */
type BatchReviewMode = 'result' | 'review' | 'scenes';

export interface BatchReviewConfig {
  /** Solo en la vista previa: el lugar en el archivo del que se ve al abrir; por defecto, el primero. */
  readonly current?: number;
  /**
   * Solo en la vista previa del asistente: `e` cierra la vista para editar el que se ve (`BatchReviewEdit`). En el
   * comando no se edita, solo se saca.
   */
  readonly editable?: boolean;
  readonly items: readonly BatchReviewItem[];
  /** Solo en la vista previa: el lugar en el archivo de los que arrancan marcados; por defecto, todos. */
  readonly kept?: readonly number[];
  /** Por defecto, `review`. */
  readonly mode?: BatchReviewMode;
  /** Avisa que se dibujó una pantalla más alta que la terminal (puede llamarse más de una vez). */
  readonly onTallPage?: () => void;
  /** El alto de la terminal; por defecto, el de stdout. */
  readonly rows?: number;
}

/** `e` en la vista previa del asistente: editar el que se ve (`edit`), con los que siguen marcados (`kept`). */
interface BatchReviewEdit {
  /** Su lugar en el archivo, desde 1. */
  readonly edit: number;
  /** El lugar en el archivo de los marcados, para volver a abrir la vista igual. */
  readonly kept: readonly number[];
}

/** Lo que devuelve la vista: los que se emiten, `false` con Esc (o al cerrar el resultado) o editar uno. */
export type BatchReviewAnswer = BatchReviewEdit | false | readonly number[];

/**
 * Lo que marca la tira de cada uno, en el orden del lote: en la vista previa, si se emite; en el resultado, si tuvo
 * problemas.
 */
type Flags = readonly boolean[];

/** Lo que cambia de un modo a otro: las marcas del paginador, su texto, las teclas y como se ve el recuadro. */
interface ModeView {
  /** Las teclas propias del modo, despues de ←→; `editable`, con la de editar. */
  readonly keys: (flag: boolean, editable: boolean) => ReadonlyArray<readonly [string, string]>;
  /** `item`, el comprobante de la marca: en el resultado, su ícono sale de cómo salió (`batchResultOutcome`). */
  readonly mark: (flag: boolean, isCurrent: boolean, item: BatchReviewItem | undefined) => string;
  /** `columns`, el ancho de la terminal. */
  readonly panelLines: (item: BatchReviewItem | undefined, flag: boolean, columns: number) => string[];
  /** La posicion en partes, a partir de `count` ("3 de 7"). */
  readonly position: (
    count: string,
    flag: boolean,
    flags: Flags,
    item: BatchReviewItem | undefined,
  ) => readonly string[];
  /** Lo que hace ←→ en la linea de teclas. */
  readonly side: string;
}

/** El actual va en negrita y en color, para encontrarlo de un vistazo en una tira larga; sin color, la forma alcanza. */
const currentMark = (symbol: UiSymbolName, color: UiTextColor = 'info') => colorize(bold(uiSymbol(symbol)), color);

/**
 * Como salio un comprobante del resultado: sin emitir, con problemas (aunque tambien tenga avisos), con avisos o bien.
 */
function batchResultOutcome(item: Pick<BatchReviewItem, 'pending' | 'problem' | 'warning'> | undefined): BatchOutcome {
  if (item?.pending) {
    return 'pending';
  }

  return item?.problem ? 'problem' : item?.warning ? 'warning' : 'ok';
}

function keptCountText(kept: Flags): string {
  const count = kept.filter(Boolean).length;

  if (count === 0) {
    return 'ninguno se emite';
  }

  return count === 1 ? '1 se emite' : `${count} se emiten`;
}

const MODES: Record<BatchReviewMode, ModeView> = {
  result: {
    // Lo emitido ya esta emitido: no hay nada que sacar. Esc tambien cierra, sin decirlo.
    keys: () => [[uiSymbol('keyEnter'), 'salir']],
    // Un punto del color de como salio cada uno (el actual, ◉); sin color, el icono de su estado, que alcanza solo.
    mark: (_problem, isCurrent, item) => batchOutcomeMark(batchResultOutcome(item), { current: isCurrent, dot: true }),
    panelLines: (item) => (item?.panel ?? '').split('\n'),
    // Solo "2 de 3": cuántos tuvieron problemas o avisos ya lo dicen el resumen de arriba y las marcas.
    position: (count) => [count],
    side: 'otro comprobante',
  },
  review: {
    keys: (kept, editable) => [
      ['espacio', kept ? 'no emitir' : 'emitir'],
      ...(editable ? [['e', 'editar'] as const] : []),
      [uiSymbol('keyEnter'), 'seguir'],
      ['esc', 'salir'],
    ],
    mark: (kept, isCurrent) => {
      if (isCurrent) {
        return currentMark(kept ? 'batchCurrent' : 'batchCurrentSkipped');
      }

      return kept ? uiSymbol('batchKept') : colorize(uiSymbol('batchSkipped'), 'muted');
    },
    // El sacado se ve atenuado; sin color, lo dice la tira.
    // El sacado, con su pie "NO SE EMITIRÁ" (asi se lee sin color) y atenuado.
    panelLines: (item, kept) => {
      const panel = (kept ? item?.panel : (item?.skippedPanel ?? item?.panel)) ?? '';

      return (kept || !shouldUseColor() ? panel : colorize(stripAnsi(panel), 'muted')).split('\n');
    },
    // "3 de 7 · 6 se emiten": si el actual se saco lo dice su recuadro.
    position: (count, _kept, flags) => [count, keptCountText(flags)],
    side: 'otro comprobante',
  },
  scenes: {
    // Esc y Enter tambien cierran, sin decirlo.
    keys: () => [['q', 'salir']],
    mark: (_flag, isCurrent) => (isCurrent ? currentMark('batchCurrent') : uiSymbol('batchKept')),
    // Hay escenas mas anchas que la terminal: cortada por la terminal, una linea partida desarma el recuadro.
    panelLines: (item, _flag, columns) =>
      (item?.panel ?? '').split('\n').map((line) => truncateVisible(line, columns, uiSymbol('ellipsis'))),
    // "comprobantes · 6 de 12".
    position: (count, _flag, _flags, item) => [...(item?.label ? [item.label] : []), count],
    side: 'otra escena',
  },
};

/**
 * El paginador de arriba del recuadro: la posicion ("3 de 7 · 6 se emiten") y debajo una marca por comprobante (el
 * actual, los que se emiten y los sacados, o como salio cada uno), centrados.
 */
function formatBatchPager(view: ModeView, items: readonly BatchReviewItem[], current: number, flags: Flags): string[] {
  return pager({
    current,
    marks: flags.map((flag, position) => view.mark(flag, position === current, items[position])),
    position: view.position(`${current + 1} de ${flags.length}`, flags[current] === true, flags, items[current]),
    // Centrado sobre el recuadro, que va centrado en el ancho de las cajas de ARCLI, no sobre una terminal ancha.
    width: panelAreaWidth(),
  });
}

/** La linea de teclas; si no entra, se parte entre una tecla y otra, nunca en el medio de una. */
function keysHelp(view: ModeView, flag: boolean, columns: number, editable: boolean): string {
  // Los simbolos de la ayuda de teclas del tema, como en "Ver todas las columnas" y la lista de filas.
  const keys: Array<readonly [string, string]> = [[uiSymbol('keysSide'), view.side], ...view.keys(flag, editable)];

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

interface ScreenState {
  readonly current: number;
  readonly error: string | undefined;
  readonly flags: Flags;
}

/**
 * La pantalla: el paginador, el recuadro del actual, el aviso y la linea de teclas. Si entra en la terminal (dejando la
 * linea del cursor), va como esta, y en una terminal baja sin las lineas en blanco. Si no, sale entera, se recorre con
 * la rueda o la barra de la terminal, y el paginador se repite abajo: al abrirla se ve el final, y ahi tiene que decir
 * donde estas.
 */
function screen(config: BatchReviewConfig, { current, error, flags }: ScreenState, rows: number): string {
  const view = MODES[config.mode ?? 'review'];
  const columns = process.stdout.columns || DEFAULT_COLUMNS;
  const flag = flags[current] === true;
  const editable = config.editable === true && (config.mode ?? 'review') === 'review';
  const strip = formatBatchPager(view, config.items, current, flags);
  const panel = view.panelLines(config.items[current], flag, columns);
  const tail = [...(error ? [colorize(`> ${error}`, 'danger')] : []), keysHelp(view, flag, columns, editable)];
  const spaced = ['', ...strip, '', '', ...panel, ''];
  // Una linea queda para el cursor.
  const fits = [
    [...spaced, ...tail],
    [...strip, ...panel, ...tail],
  ].find((lines) => heightOf(lines.join('\n'), columns) < rows);

  return (fits ?? [...spaced, ...strip, '', ...tail]).join('\n');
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
const isEdit = (key: KeypressEvent) => key.name === 'e' && !key.ctrl;
const isQuit = (key: KeypressEvent) => key.name === 'q' && !key.ctrl;

type Status = 'cancelled' | 'done' | 'idle';

/**
 * El lote de `--cargar` en la terminal, un comprobante por vez: arriba el paginador (la posicion y una tira de marcas),
 * siempre en el mismo lugar aunque el recuadro cambie de alto; debajo el recuadro del actual y una linea de teclas. ←/→
 * pasan de uno a otro (no pasan del primero ni del ultimo).
 *
 * Una pantalla mas alta que la terminal se imprime entera (`screen`). @inquirer no puede borrar lo que ya se desplazo:
 * antes de volver a dibujarla o de cerrarla se la manda entera al historial (`scrollIntoHistory`), asi en lo visible no
 * queda nada de la anterior y en el historial queda completa. Por eso una tecla que no cambia nada no la redibuja.
 *
 * - En la vista previa (`review`), la tira marca cuales se emiten: espacio saca el actual o lo vuelve a sumar, Enter
 *   sigue con los marcados y Esc sale sin ninguno (`false`). Devuelve el lugar en el archivo (desde 1) de los que se
 *   emiten. En el asistente (`editable`), `e` la cierra para editar el que se ve (`BatchReviewEdit`), y al volver se
 *   abre con `kept` y `current`.
 * - En el resultado (`result`), la tira marca como salio cada uno (bien, con avisos, con problemas, sin emitir) y no hay nada que sacar: Enter o Esc cierran
 *   (`false`) sin dejar nada en pantalla: quien la abrio escribio arriba el resumen, y lo repite si hubo una pantalla
 *   alta.
 * - En las escenas de `arcli storybook` (`scenes`), el paginador dice el nombre de cada una ("comprobantes · 6 de 12")
 *   y no hay nada que sacar: q, Esc o Enter cierran (`false`) sin dejar nada en pantalla. Las lineas mas anchas que la
 *   terminal se cortan con "…".
 *
 * Ctrl+C lo corta como a cualquier pregunta. Se abre con `reviewBatchPanels` o `showBatchResultPanels` de `prompts`,
 * como toda pregunta.
 */
export const batchReviewPrompt = createPrompt((config: BatchReviewConfig, done: (value: BatchReviewAnswer) => void) => {
  const { items } = config;
  // El resultado y las escenas solo se recorren: no hay nada que sacar ni que editar.
  const readOnly = config.mode === 'result' || config.mode === 'scenes';
  const isScenes = config.mode === 'scenes';
  const [status, setStatus] = useState<Status>('idle');
  const [current, setCurrent] = useState(() =>
    Math.max(
      0,
      items.findIndex(({ index }) => index === config.current),
    ),
  );
  const [kept, setKept] = useState<Flags>(() => items.map(({ index }) => config.kept?.includes(index) ?? true));
  const [error, setError] = useState<string | undefined>(undefined);
  const flags = readOnly ? items.map(({ problem }) => problem === true) : kept;
  const rows = config.rows ?? terminalRows();
  /** Cuántas líneas ocupa lo que está dibujado. */
  const drawn = useRef(0);

  useKeypress((key, rl) => {
    // Lo que se tipea no es una respuesta: readline no tiene que juntarlo.
    rl.clearLine(0);

    if (status !== 'idle') {
      return;
    }

    // El alto de ahora, no el del último dibujo: la terminal pudo cambiar de tamaño.
    const height = config.rows ?? terminalRows();
    const tall = drawn.current >= height;
    // Antes de cada cambio en la pantalla (`redraw`), y el aviso de la tecla anterior se va.
    const redraw = () => {
      if (tall) {
        scrollIntoHistory(rl, height);
      }

      setError(undefined);
    };
    const cancel = (value: BatchReviewAnswer) => {
      redraw();
      setStatus('cancelled');
      done(value);
    };
    const next = Math.min(items.length - 1, Math.max(0, current + (isRight(key) ? 1 : -1)));

    if (readOnly && (isEnterKey(key) || isEscape(key) || (isScenes && isQuit(key)))) {
      cancel(false);
    } else if (isEnterKey(key)) {
      const chosen = items.filter((_, position) => kept[position]).map(({ index }) => index);

      if (chosen.length > 0) {
        redraw();
        setStatus('done');
        done(chosen);
      } else if (!tall || error !== NOTHING_MARKED) {
        redraw();
        setError(NOTHING_MARKED);
      }
    } else if (isEscape(key)) {
      cancel(false);
    } else if ((isLeft(key) || isRight(key)) && next !== current) {
      redraw();
      setCurrent(next);
    } else if (isEdit(key) && config.editable && !readOnly && items[current]) {
      // Como Esc, no deja nada en pantalla: el asistente pregunta qué cambiar y vuelve a abrirla.
      cancel({
        edit: items[current].index,
        kept: items.filter((_, position) => kept[position]).map(({ index }) => index),
      });
    } else if (isSpaceKey(key) && !readOnly) {
      redraw();
      setKept(kept.map((value, position) => (position === current ? !value : value)));
    } else if (!tall) {
      setError(undefined);
    }
  });

  if (status === 'cancelled') {
    return '';
  }

  if (status === 'done') {
    return doneLine(kept, items);
  }

  const view = screen(config, { current, error, flags }, rows);

  drawn.current = heightOf(view, process.stdout.columns || DEFAULT_COLUMNS);

  if (drawn.current >= rows) {
    config.onTallPage?.();
  }

  return view + CURSOR_HIDE;
});
