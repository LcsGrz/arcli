import {
  createPrompt,
  isEnterKey,
  type KeypressEvent,
  makeTheme,
  Separator,
  useEffect,
  useKeypress,
  useMemo,
  usePrefix,
  useRef,
  useState,
} from '@inquirer/core';

import { colorize, pointerRow, scrollHint, scrollWindow } from '../../ui';

import {
  FILTER_HELP_KEY,
  filterCountLine,
  filterPromptLine,
  matchesSearch,
  noMatchesLine,
  rankBySearch,
  sameSearch,
  searchWords,
} from './filter-list';
import { isCursorKey, useListCursor } from './list-cursor';

/** Oculta el cursor de la terminal mientras se muestra la lista; @inquirer lo vuelve a mostrar al cerrarla. */
const CURSOR_HIDE = '\u001B[?25l';

type HelpKey = [string, string];

export interface ListSelectChoice<T> {
  readonly description?: string;
  /** Se ve apagada y Enter no la elige; con texto, ese texto va al lado (por ejemplo "(sin datos)"). */
  readonly disabled?: boolean | string;
  /** Lo que se compara con lo escrito, ademas del nombre: por ejemplo, el codigo de ARCA de una moneda. */
  readonly keywords?: string;
  readonly name: string;
  readonly short?: string;
  readonly value: T;
}

/** Lo escrito y la opcion marcada (`undefined` si lo escrito no deja ninguna). */
export interface ListSelectState<V> {
  readonly term: string;
  readonly value: V | undefined;
}

/**
 * Un separador que se sigue viendo mientras se filtra, como "Cargando…": los demas (lineas en blanco, reglas) se
 * ocultan junto con las opciones que no coinciden.
 */
export class PinnedSeparator extends Separator {}

/**
 * Lo que puede cambiar en una lista ya abierta, sin mover la marcada ni lo escrito: lo que va arriba de la pregunta y
 * una opcion que se suma antes de las demas.
 */
export interface LiveList<T> {
  readonly firstChoice: () => ListSelectChoice<T> | undefined;
  /** Avisa que algo cambio. Devuelve como dejar de escuchar. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Vacio, nada. */
  readonly top: () => string;
}

/** Lo que va arriba de la pregunta, con su linea en blanco. */
export function topBlock(text: string): string {
  return text ? `${text}\n\n` : '';
}

interface ListSelectStyle {
  readonly style: {
    readonly description: (text: string) => string;
    readonly keysHelpTip: (keys: HelpKey[]) => string;
  };
}

/**
 * Una tecla propia de la lista, como "c copiar el comando": va en la ayuda de teclas y, al apretarla, lo que devuelve
 * `run` queda debajo de la lista (por ejemplo, "Comando copiado.") hasta la proxima. No elige ni cierra la lista. Una letra
 * que no use otra cosa de la misma lista: con el filtro, esa letra ya no filtra.
 */
export interface ListSelectKey {
  readonly action: string;
  readonly key: string;
  readonly run: () => string;
}

export interface ListSelectConfig<T, B> {
  /** Boton fijo debajo de la lista ("← Volver"), separado por una linea en blanco: no se desplaza con las opciones. */
  readonly back?: { readonly label: string; readonly value: B };
  readonly choices: ReadonlyArray<ListSelectChoice<T> | Separator>;
  readonly default?: B | T;
  /**
   * `true`: escribir filtra, en las listas de datos (clientes, monedas, comprobantes, cuentas, tipos de ARCA). Por
   * defecto no filtra: en un menú o una pregunta con botones, escribir no hace nada.
   */
  readonly filter?: boolean;
  /** Lo escrito con que arranca, al redibujar la misma lista (por ejemplo, cuando termina una carga). */
  readonly initialTerm?: string;
  /** Teclas propias, ver `ListSelectKey`. */
  readonly keys?: readonly ListSelectKey[];
  /** Lo que puede cambiar con la lista abierta. */
  readonly live?: LiveList<T>;
  readonly message: string;
  /** Lo escrito y la marcada despues de cada tecla, para redibujar la lista igual (con `initialTerm` y `default`). */
  readonly onChange?: (state: ListSelectState<B | T>) => void;
  /** Filas de opciones visibles; si no entran todas, la lista se desplaza y avisa cuantas quedan arriba y abajo. */
  readonly pageSize: number;
  readonly theme: {
    readonly prefix?: { readonly done: string; readonly idle: string };
    readonly spinner?: { readonly frames: string[]; readonly interval: number };
    readonly style: ListSelectStyle['style'] & { readonly message?: (text: string, status: string) => string };
  };
}

/** La tecla propia que se apreto, sin Ctrl ni Shift. */
function ownKey(keys: readonly ListSelectKey[] | undefined, key: KeypressEvent): ListSelectKey | undefined {
  return key.ctrl || key.shift ? undefined : keys?.find((own) => own.key === key.name);
}

/** La posicion de "Volver": despues de la ultima opcion. */
const BACK_ROW = -1;
/** Ninguna marcada: lo escrito no coincide con ninguna opcion. Enter no hace nada y ↓ marca la primera que haya. */
const NO_ROW = -2;
/**
 * Las lineas que suma el filtro: "Filtrar:", su linea en blanco y "3 de 37" (como `FILTER_LIST_EXTRA_LINES`, sin el
 * encabezado, que esta lista no tiene).
 */
const FILTER_LINES = 3;
/** Al frente de una lista con `live`: la opcion que se puede sumar y su linea en blanco. Ocultas hasta que esta. */
const LIVE_ROWS = 2;
/** Los avisos "↑ 3 más" y "↓ 12 más". */
const SCROLL_HINT_LINES = 2;

function isOption<T>(item: ListSelectChoice<T> | Separator): item is ListSelectChoice<T> {
  return !Separator.isSeparator(item);
}

/** Si la opcion coincide con lo escrito, por su nombre o sus `keywords`. */
function choiceMatches<T>(item: ListSelectChoice<T> | Separator, term: string): item is ListSelectChoice<T> {
  return isOption(item) && matchesSearch(`${item.name} ${item.keywords ?? ''}`, term);
}

/**
 * Las posiciones `indices` de `items`, con las opciones que mejor coinciden con lo escrito primero (`rankBySearch`:
 * "factura c" marca la Factura C y no la A). Los separadores fijos ("Cargando…") quedan donde estaban: se ordena cada
 * tramo de opciones entre ellos. Sin nada escrito, el orden no cambia.
 */
function rankMatches<T>(
  items: ReadonlyArray<ListSelectChoice<T> | Separator>,
  indices: readonly number[],
  term: string,
): number[] {
  if (searchWords(term).length === 0) {
    return [...indices];
  }

  const textOf = (index: number) => {
    const item = items[index] as ListSelectChoice<T>;

    return `${item.name} ${item.keywords ?? ''}`;
  };
  const ranked: number[] = [];
  let run: number[] = [];

  for (const index of [...indices, undefined]) {
    const item = index === undefined ? undefined : items[index];

    if (item !== undefined && isOption(item)) {
      run.push(index as number);
      continue;
    }

    ranked.push(...rankBySearch(run, textOf, term), ...(index === undefined ? [] : [index]));
    run = [];
  }

  return ranked;
}

/**
 * Lo que se dibuja, en orden: con lo escrito, las opciones que coinciden (las que mejor coinciden primero, por
 * tramos: `rankMatches`) y los separadores fijos; sin nada escrito, todo. Las primeras `hiddenRows` no se ven.
 */
function shownRows<T>(
  items: ReadonlyArray<ListSelectChoice<T> | Separator>,
  term: string,
  hiddenRows: number,
): number[] {
  const filtering = searchWords(term).length > 0;

  return rankMatches(
    items,
    items.flatMap((item, index) =>
      index >= hiddenRows && (!filtering || choiceMatches(item, term) || item instanceof PinnedSeparator)
        ? [index]
        : [],
    ),
    term,
  );
}

/**
 * Las filas de la parte que se desplaza. Sin filtro, `pageSize`. Con filtro, en una lista que entra entera, igual
 * (lo filtrado entra). En una que se desplaza, el lugar es `pageSize` mas los dos avisos: lo filtrado va sin
 * desplazarse si entra junto con las lineas del filtro y, si no, la pagina les deja lugar para que "Volver" no se vaya
 * de la pantalla.
 */
function filteredPageSize(pageSize: number, total: number, shown: number, filtering: boolean): number {
  if (!filtering || total <= pageSize) {
    return pageSize;
  }

  const room = pageSize + SCROLL_HINT_LINES;

  return shown + FILTER_LINES <= room ? shown : Math.max(1, room - FILTER_LINES - SCROLL_HINT_LINES);
}

/**
 * Lista para elegir una opcion, como @inquirer/select, pero con "Volver" fijo debajo de la parte que se desplaza y
 * con un aviso de las opciones que no se ven ("↑ 3 más", "↓ 12 más"). En @inquirer/select "Volver" era una opcion
 * mas y se iba de la pantalla con el resto.
 *
 * Con `filter: true`, escribir filtra las opciones con la misma busqueda que `filterList` (`matchesSearch`: sin tildes,
 * por palabras y por `keywords`). Lo escrito se ve en "Filtrar:" y queda hasta que se borra con Backspace; sin nada
 * escrito, la lista se ve como siempre. Sin el, escribir no hace nada.
 */
export const listSelect = createPrompt(
  <T, B = never>(config: ListSelectConfig<T, B>, done: (value: B | T) => void): string => {
    const theme = makeTheme<ListSelectStyle>(config.theme);
    const filterable = config.filter === true;
    const [status, setStatus] = useState<'done' | 'idle'>('idle');
    const [term, setTerm] = useState(filterable ? (config.initialTerm ?? '') : '');
    // Lo que dijo la ultima tecla propia (`ListSelectKey`).
    const [keyNotice, setKeyNotice] = useState('');
    const prefix = usePrefix({ status, theme });
    // Un cambio de `live` se dibuja de una vez: las posiciones de las demas filas no dependen de el.
    const [, setLiveVersion] = useState(0);
    const firstChoice = config.live?.firstChoice();
    const items = useMemo(
      () => (config.live ? [firstChoice ?? new Separator(' '), new Separator(' '), ...config.choices] : config.choices),
      [config.choices, firstChoice],
    );
    const liveRows = config.live ? LIVE_ROWS : 0;
    // Si la que se sumo quedo marcada por lo escrito, y no con las flechas.
    const liveMarkedBySearch = useRef(false);
    const hiddenRows = firstChoice ? 0 : liveRows;
    const filtering = searchWords(term).length > 0;
    // Con algo escrito, las opciones que coinciden y los separadores fijos; las posiciones son las de `items`.
    // Filtrando, las que mejor coinciden van primero (`rankMatches`).
    const shown = useMemo(() => shownRows(items, term, hiddenRows), [items, term, hiddenRows]);
    const navigable = useMemo(
      () => shown.filter((index) => isOption(items[index] as ListSelectChoice<T> | Separator)),
      [items, shown],
    );
    const { active, move, setActive } = useListCursor(() => {
      if (config.back && config.default === config.back.value) {
        return BACK_ROW;
      }

      const index = items.findIndex(
        (item, position) =>
          isOption(item) && !item.disabled && item.value === config.default && navigable.includes(position),
      );

      return index === -1 ? (navigable[0] ?? (filtering ? NO_ROW : BACK_ROW)) : index;
    });
    const activeItem = active < 0 ? undefined : (items[active] as ListSelectChoice<T> | undefined);

    // Lo escrito con que arranca va a la linea de readline, para seguir editandolo.
    useEffect((rl) => {
      if (term) {
        rl.write(term);
      }
    }, []);

    useEffect(() => config.live?.subscribe(() => setLiveVersion((version) => version + 1)), []);

    const report = (nextTerm: string, row: number) => {
      const value =
        row === BACK_ROW
          ? config.back?.value
          : row === NO_ROW
            ? undefined
            : (items[row] as ListSelectChoice<T> | undefined)?.value;

      config.onChange?.({ term: nextTerm, value });
    };

    useKeypress((key, rl) => {
      const own = ownKey(config.keys, key);

      // El aviso de una tecla propia dura hasta la proxima tecla.
      if (!own) {
        setKeyNotice('');
      }

      if (isEnterKey(key)) {
        if (active === BACK_ROW && config.back) {
          setStatus('done');
          done(config.back.value);
        } else if (activeItem && !activeItem.disabled) {
          setStatus('done');
          done(activeItem.value);
        } else {
          // Enter sin nada que elegir: readline ya vacio la linea, y lo escrito tiene que seguir para editarlo.
          rl.write(term);
        }
      } else if (own) {
        // No se escribe: lo escrito queda como estaba.
        rl.clearLine(0);
        rl.write(term);
        setKeyNotice(own.run());
      } else if (isCursorKey(key)) {
        // Las flechas no escriben: readline las tomaria como historial y borraria lo escrito.
        rl.clearLine(0);
        rl.write(term);

        // Las filas que se recorren con las flechas, con "Volver" al final.
        const next = move(key, config.back ? [...navigable, BACK_ROW] : navigable);

        if (next !== undefined) {
          liveMarkedBySearch.current = false;
          report(term, next);
        }
      } else if (!filterable) {
        // Sin filtro, lo que se escribe no se junta en la linea.
        rl.clearLine(0);
      } else if (rl.line !== term) {
        const nextTerm = rl.line;
        let next = active;

        if (searchWords(nextTerm).length === 0) {
          // Al borrar lo escrito, la marcada (tambien "Volver") queda donde estaba; si no habia ninguna (o la habia
          // marcado la busqueda y se sumo con la lista abierta), la primera.
          const first = items.findIndex((item, index) => index >= liveRows && isOption(item));

          next = active === NO_ROW || liveMarkedBySearch.current ? (first === -1 ? BACK_ROW : first) : active;
          liveMarkedBySearch.current = false;
        } else if (!sameSearch(nextTerm, term)) {
          // Otra busqueda marca la primera que coincide y se puede elegir. Un espacio o un Tab no la mueven.
          // La que se sumo con la lista abierta, solo si no hay otra.
          // En el orden en que se dibujan, con los mismos tramos entre separadores fijos: la marcada es la primera de
          // las que se ven, no una de abajo de "Cargando…".
          const matches = shownRows(items, nextTerm, hiddenRows).filter((index) =>
            isOption(items[index] as ListSelectChoice<T> | Separator),
          );
          const others = matches.filter((index) => index >= liveRows);

          next =
            (others.length > 0 ? others : matches).find((index) => !(items[index] as ListSelectChoice<T>).disabled) ??
            others[0] ??
            matches[0] ??
            NO_ROW;
          liveMarkedBySearch.current = next >= 0 && next < liveRows;
        }

        setTerm(nextTerm);
        setActive(next);
        report(nextTerm, next);
      }
    });

    const message = theme.style.message(config.message, status);
    const top = topBlock(config.live?.top() ?? '');

    if (status === 'done') {
      const answer = activeItem ? (activeItem.short ?? activeItem.name) : (config.back?.label ?? '');

      return `${top}${[prefix, message, theme.style.answer(answer)].filter(Boolean).join(' ')}`;
    }

    const pageSize = filteredPageSize(config.pageSize, items.length - hiddenRows, shown.length, filtering);
    // Con "Volver" marcado, la pagina queda donde estaba: al final, porque se llega desde la ultima opcion.
    const anchor = active < 0 ? shown.length - 1 : Math.max(0, shown.indexOf(active));
    const page = scrollWindow(shown.length, anchor, pageSize);
    const countOptions = (from: number, to: number) =>
      shown.slice(from, to).filter((index) => isOption(items[index] as ListSelectChoice<T> | Separator)).length;
    const rows = shown.slice(page.start, page.end).map((index) => {
      const item = items[index] as ListSelectChoice<T> | Separator;

      if (!isOption(item)) {
        return ` ${item.separator}`;
      }

      const isActive = index === active;

      if (item.disabled) {
        const label = typeof item.disabled === 'string' ? `${item.name} ${item.disabled}` : item.name;

        return colorize(pointerRow(label, isActive), 'muted');
      }

      return pointerRow(item.name, isActive, theme.style.highlight);
    });
    const help = theme.style.keysHelpTip([
      ['↑↓', 'navigate'],
      ['⏎', 'select'],
      ...(config.keys ?? []).map(({ action, key }): HelpKey => [key, action]),
      ...(filterable ? [FILTER_HELP_KEY] : []),
    ]);
    const head = [prefix, message].filter(Boolean).join(' ');
    // Lo escrito, como en `filterList`: en su propia linea debajo de la pregunta, con una linea en blanco antes de la lista.
    const question = filtering ? `${head}${head.endsWith('\n') ? '\n' : ' '}${filterPromptLine(term)}\n ` : head;
    const lines = [
      question,
      ...(page.scrolls ? [scrollHint('above', countOptions(0, page.start))] : []),
      ...(filtering && navigable.length === 0 ? [noMatchesLine(term)] : []),
      ...rows,
      ...(page.scrolls ? [scrollHint('below', countOptions(page.end, shown.length))] : []),
      filterCountLine(term.trim(), navigable.length, items.filter(isOption).length),
      ...(config.back ? [' ', pointerRow(config.back.label, active === BACK_ROW, theme.style.highlight)] : []),
      ...(keyNotice ? [' ', ` ${keyNotice}`] : []),
      ' ',
      activeItem?.description ? theme.style.description(activeItem.description) : '',
      help,
    ];

    return `${top}${lines.filter(Boolean).join('\n').trimEnd()}${CURSOR_HIDE}`;
  },
);
