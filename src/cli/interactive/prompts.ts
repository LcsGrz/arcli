import { Separator } from '@inquirer/core';
import { emitKeypressEvents } from 'node:readline';

import { joinWithAnd } from '../../lib/text/join-with-and';
import type { RowEdits } from '../../modules/interactive/row-marks';
import { BACK, type Back } from '../../modules/interactive/wizard';
import {
  type ActionIcon,
  bold,
  codeSpans,
  colorize,
  keysHelpSeparator,
  uiSymbol,
  usesAsciiBorders,
  withIcon,
  writeTerminalRaw,
} from '../../ui';

import { actionChoice } from './action-choice';
import {
  type BatchReviewAnswer,
  type BatchReviewConfig,
  type BatchReviewItem,
  batchReviewPrompt,
} from './batch-review-prompt';
import { blockPager, type BlockPagerViews } from './block-pager';
import { filterList, type FilterListRow } from './filter-list';
import { listSelect, type ListSelectKey, type ListSelectState, type LiveList, topBlock } from './list-select';
import { multiSelect } from './multi-select';
import { openPrompt } from './output-guard';
import { pathInput } from './path-input';
import { promptColors } from './prompt-theme';
import { rowActionsList, type RowActionsListConfig } from './row-actions-list';
import { type HelpKey, terminalRows } from './terminal';
import { SKIP_HINT, SKIP_ROW, TAB_ANSWER } from './text-hints';
import { textInput } from './text-input';
import { textQuestion } from './text-question';

export interface Choice<T> {
  readonly description?: string;
  /** Se ve apagada y no se puede elegir; con texto, ese texto va al lado. */
  readonly disabled?: boolean | string;
  /** Lo que se compara con lo escrito para filtrar, ademas del nombre: por ejemplo, el codigo de ARCA de una moneda. */
  readonly keywords?: string;
  readonly name: string;
  /** Lo que queda en la linea "✔ pregunta respuesta" al elegirla; por defecto, `name`. */
  readonly short?: string;
  readonly value: T;
}

// La ayuda de teclas de @inquirer viene en ingles.
const HELP_TRANSLATIONS: Record<string, HelpKey> = {
  'a all': ['a', 'todos'],
  'i invert': ['i', 'invertir'],
  'space select': ['espacio', 'marcar'],
  '↑↓ navigate': [uiSymbol('keysMove'), 'mover'],
  '⏎ select': [uiSymbol('keyEnter'), 'elegir'],
  '⏎ submit': [uiSymbol('keyEnter'), 'confirmar'],
};

function keysHelpTip(extra: readonly HelpKey[]): (keys: HelpKey[]) => string {
  return (keys) =>
    [...keys.map(([key, action]): HelpKey => HELP_TRANSLATIONS[`${key} ${action}`] ?? [key, action]), ...extra]
      .map(([key, action]) => `${bold(key)} ${colorize(action, 'muted')}`)
      .join(colorize(keysHelpSeparator(), 'muted'));
}

/**
 * La pregunta activa lleva dos lineas en blanco arriba, para separarla de las ya respondidas. Al responderla
 * @inquirer la redibuja con el prefijo "done", sin esas lineas, y las respuestas quedan juntas.
 */
// Con `get`: se pintan al preguntar, con el tema que este elegido en ese momento.
const promptPrefix = (top: string) => ({
  get done() {
    return colorize(uiSymbol('done'), 'success');
  },
  get idle() {
    return `${top}${colorize('?', 'info')}`;
  },
});
const PROMPT_PREFIX = promptPrefix('\n\n');
/** Una sola linea arriba: para una pregunta que ya tiene una linea en blanco fija antes, como el menu bajo la barra. */
const COMPACT_PROMPT_PREFIX = promptPrefix('\n');
const TIGHT_PROMPT_PREFIX = promptPrefix('');

/**
 * Las lineas en blanco arriba de una pregunta: dos; con `true`, una, y con `sin-linea`, ninguna (queda la fija de lo que
 * va antes).
 */
export type CompactTop = 'sin-linea' | boolean;

// Los iconos y el spinner de @inquirer son Unicode: con ARCLI_ASCII=1 se reemplazan.
const ASCII_THEME = usesAsciiBorders()
  ? {
      icon: { cursor: uiSymbol('pointer') },
      spinner: { frames: ['-', '\\', '|', '/'], interval: 80 },
    }
  : {};

/**
 * En las listas, mientras la pregunta esta activa, una linea en blanco entre la pregunta y las opciones, y otra
 * entre la descripcion de la opcion marcada y la ayuda de teclas.
 */
function listStyle(extraKeys: readonly HelpKey[]) {
  return {
    ...promptColors(),
    // Un comando entre backticks de la descripcion (como `arcli datos`), con su color: se distingue del texto.
    description: (text: string) => `${codeSpans(colorize(text, 'info'))}\n`,
    keysHelpTip: keysHelpTip(extraKeys),
    message: (text: string, status: string) => (status === 'done' ? bold(text) : `${bold(text)}\n`),
  };
}

// Funciones: los colores son los del tema elegido al preguntar, no al cargar el modulo.
const menuTheme = (prefix = PROMPT_PREFIX) => ({ ...ASCII_THEME, prefix, style: listStyle([]) });
const stepTheme = () => ({ ...ASCII_THEME, prefix: PROMPT_PREFIX, style: listStyle([['esc', 'volver']]) });
const textTheme = () => ({
  ...ASCII_THEME,
  prefix: PROMPT_PREFIX,
  style: { ...promptColors(), defaultAnswer: (text: string) => colorize(`enter: ${text}`, 'muted') },
});

/** Lo que puede cambiar en una lista con Esc (`escapeValue`) ya abierta. */
export interface LiveChoices<T> extends LiveList<T> {
  /** Da lo de arriba por ultima vez, para dejarlo en el historial. */
  readonly settleTop: () => string;
}

function liveChoice<T>(live: LiveList<T> | undefined): Array<Choice<T>> {
  const choice = live?.firstChoice();

  return choice ? [choice] : [];
}

/**
 * Una lista simple. Con `escapeValue`, Esc la cierra devolviendo ese valor (por ejemplo, "volver", "no" o
 * "salir") y la ayuda de teclas lo muestra con `escapeLabel`; sin el, Esc no hace nada. Con `back`, un boton
 * ("← Volver") fijo debajo de las opciones, que no se desplaza con ellas. Con `compactTop`, una sola linea en blanco
 * arriba en lugar de dos. Con `filter: true`, escribir filtra: solo en las listas de datos, no en los menús ni en las
 * preguntas con botones (docs/design-system.md, "Listas que se filtran"). Con `live`, lo de arriba de la
 * pregunta y la primera opcion pueden cambiar mientras esta abierta; al cerrarse, por lo que sea, queda escrito
 * `settleTop`. Con `pageSize`, las filas que se ven sin desplazar (por defecto, 12).
 */
export async function chooseOne<T>(
  message: string,
  choices: ReadonlyArray<Choice<T> | Separator>,
  defaultValue?: T,
  options: {
    readonly back?: { readonly label: string; readonly value: T };
    readonly compactTop?: CompactTop;
    readonly escapeLabel?: string;
    readonly escapeValue?: T;
    readonly filter?: boolean;
    /** Teclas propias de la lista, como "c copiar el comando" (`ListSelectKey`). */
    readonly keys?: readonly ListSelectKey[];
    /** Cierra la lista desde afuera para volver a dibujarla (con `escapeValue`): devuelve `value`. */
    readonly interrupt?: { readonly signal: AbortSignal; readonly value: T };
    /**
     * Al volver a dibujarla: lo que se escribió mientras tanto vale para esta. Sin esto, @inquirer descarta lo que llega
     * antes de que la pregunta esté en pantalla.
     */
    readonly keepTyped?: boolean;
    readonly live?: LiveChoices<T>;
    /** La marcada despues de cada flecha, para volver a dibujarla en la misma. */
    readonly onChange?: (state: ListSelectState<T>) => void;
    readonly pageSize?: number;
  } = {},
): Promise<T> {
  const {
    back,
    compactTop = false,
    escapeLabel = 'volver',
    escapeValue,
    filter,
    interrupt,
    keepTyped,
    keys,
    live,
  } = options;
  const prefix = compactTop === 'sin-linea' ? TIGHT_PROMPT_PREFIX : compactTop ? COMPACT_PROMPT_PREFIX : PROMPT_PREFIX;
  const config = {
    back,
    choices,
    default: defaultValue,
    filter,
    keys,
    live,
    message,
    onChange: options.onChange,
    pageSize: options.pageSize ?? MIN_PAGE_SIZE,
    theme:
      escapeValue === undefined
        ? menuTheme(prefix)
        : { ...ASCII_THEME, prefix, style: listStyle([['esc', escapeLabel] as HelpKey]) },
  };

  if (escapeValue === undefined) {
    return openPrompt((signal) => (signal ? listSelect<T, T>(config, { signal }) : listSelect<T, T>(config)));
  }

  const result = await runStepPrompt(
    async (context) => {
      try {
        const answer = listSelect<T, T>(config, context);

        if (keepTyped) {
          // @inquirer dibuja en el próximo `setImmediate` y tira lo que se lee antes: la entrada espera hasta después.
          process.stdin.pause();
          setImmediate(() => {
            if (!context.signal.aborted) {
              process.stdin.resume();
            }
          });
        }

        return await answer;
      } finally {
        if (live) {
          writeTerminalRaw(topBlock(live.settleTop()));
        }
      }
    },
    (answer) => ({
      answer: back && answer === back.value ? back.label : choiceName([...liveChoice(live), ...choices], answer),
      message,
    }),
    interrupt?.signal,
  );

  if (!('answer' in result) && interrupt?.signal.aborted) {
    return interrupt.value;
  }

  return 'answer' in result && result.answer !== BACK ? result.answer : escapeValue;
}

/*
 * Con aclaracion, va antes de los dos puntos y solo mientras se responde: en la linea "✔ pregunta respuesta" queda la
 * pregunta sola, asi un Enter vacio se ve vacio (TUI-19).
 */
export async function askText(
  message: string,
  options: {
    readonly defaultValue?: string;
    /** Ver `TextStepOptions.hint`. */
    readonly hint?: string;
    /** Ver `TextStepOptions.previousAnswer`: arranca escrito y se puede borrar. */
    readonly previousAnswer?: string;
    readonly validate?: (value: string) => string | true;
  } = {},
): Promise<string> {
  const question = textQuestion(message);
  const previousAnswer = options.previousAnswer?.trim() || undefined;
  const answer = await openPrompt((signal) =>
    textInput(
      {
        default: options.defaultValue,
        initial: previousAnswer,
        message: textQuestion(message, options.hint),
        theme: textTheme(),
        validate: options.validate,
      },
      // Con aclaracion, la linea de la respuesta se escribe aparte, sin ella.
      { ...(options.hint ? { clearPromptOnDone: true } : {}), ...(signal ? { signal } : {}) },
    ),
  );

  if (options.hint) {
    writeAnsweredLine(question, answer.trim());
  }

  return answer.trim();
}

/**
 * Si o no; Esc cuenta como no. Escribir no filtra, como en cualquier pregunta con botones: Enter elige la marcada. Por
 * defecto el "Sí" lleva `✓` y el "No", `✕` (`actionChoice`); `icons` cambia el de cada lado, nunca lo saca.
 */
export async function confirm(
  message: string,
  yesLabel: string,
  noLabel = 'Cancelar',
  live?: LiveChoices<boolean>,
  options: ConfirmOptions = {},
): Promise<boolean> {
  return chooseOne(
    message,
    [
      actionChoice(options.icons?.yes ?? 'check', yesLabel, true),
      actionChoice(options.icons?.no ?? 'cross', noLabel, false),
    ],
    options.defaultAnswer,
    { compactTop: options.compactTop, escapeValue: false, live },
  );
}

/** Cómo arranca una confirmación. */
export interface ConfirmOptions {
  /** Una sola línea en blanco arriba: va pegada al panel que explica qué pasa (ver src/cli/confirm-below.ts). */
  readonly compactTop?: boolean;
  /** La opción marcada al abrir; sin ella, la primera ("Sí"). */
  readonly defaultAnswer?: boolean;
  /**
   * El ícono de cada botón, cuando no es el de siempre: todo botón lleva uno (ver docs/design-system.md, "Botones de
   * acción"). En "¿Agregás más datos?" el que guarda es el "No" (`{ no: 'check', yes: 'edit' }`).
   */
  readonly icons?: { readonly no?: ActionIcon; readonly yes?: ActionIcon };
}

/** Ctrl+C dentro de un prompt de @inquirer. */
export { isPromptCancellation } from '../prompt-cancellation';

// Lineas que ocupa el prompt fuera de la lista: linea en blanco, pregunta, descripcion y ayuda de teclas.
const PROMPT_CHROME_LINES = 6;
// "← Volver" y la linea en blanco que lo separa de las opciones, fijos debajo de la lista.
const BACK_LINES = 2;
// Los avisos "↑ 3 más" y "↓ 12 más" de una lista que se desplaza.
const SCROLL_HINT_LINES = 2;
const MIN_PAGE_SIZE = 12;
const MIN_SCROLL_PAGE_SIZE = 3;

/**
 * Alto de la parte que se desplaza para `count` filas: todas si entran en la terminal (junto con "Volver", salvo con
 * `back: false`), si no las que entren con los avisos de arriba y abajo. `extraLines`: lo que el prompt suma fuera de
 * la lista, como el filtro y el encabezado de una lista que se filtra.
 */
export function fitPageSize(
  count: number,
  options: { readonly back?: boolean; readonly extraLines?: number } = {},
): number {
  const available =
    terminalRows() - PROMPT_CHROME_LINES - (options.extraLines ?? 0) - (options.back === false ? 0 : BACK_LINES);

  // Si no entra, la pagina se achica a lo que entra (con un minimo chico), asi "Volver" no queda fuera de la pantalla.
  return count <= available
    ? Math.max(MIN_PAGE_SIZE, count)
    : Math.max(MIN_SCROLL_PAGE_SIZE, available - SCROLL_HINT_LINES);
}

/** "← Volver" al final de una lista, fijo debajo de las opciones aunque la lista se desplace. */
export const BACK_CHOICE = { name: withIcon('back', 'Volver'), value: BACK } as const;
// Alternativa a Esc, por si la terminal no la manda.
const BACK_TEXT = '<';
const ESCAPE_REASON = 'esc';
/** La linea atenuada debajo de una pregunta de texto de un paso. */
const ESCAPE_HELP = '[esc] para volver';

/** La misma linea que deja @inquirer al responder; hace falta cuando el prompt se borra al cerrarse. */
function writeAnsweredLine(message: string, answer: string): void {
  writeTerminalRaw(`${PROMPT_PREFIX.done} ${bold(message)} ${colorize(answer, 'info')}\n`);
}

type StepPromptResult<T> = { readonly aborted: true } | { readonly answer: Back | T };

/**
 * Corre un prompt de paso que se cierra con Esc (vuelve al paso anterior) o cuando se aborta `signal`.
 * El prompt se borra al cerrarse, asi una pregunta abandonada no queda en pantalla; si se respondio,
 * se escribe la linea "✔ pregunta respuesta" igual que siempre.
 */
async function runStepPrompt<T>(
  run: (context: { clearPromptOnDone: boolean; signal: AbortSignal }) => Promise<T>,
  /** Sin linea (`undefined`), el prompt se borra y no deja rastro, como una lista que solo se mira. */
  answeredLine: (answer: T) => { readonly answer: string; readonly message: string } | undefined,
  signal?: AbortSignal,
): Promise<StepPromptResult<T>> {
  // Antes de escuchar el teclado: con algo escuchando y sin pregunta que lo cierre, el proceso no termina.
  return openPrompt((lost) =>
    listenAndRun(run, answeredLine, signal && lost ? AbortSignal.any([signal, lost]) : (lost ?? signal)),
  );
}

async function listenAndRun<T>(
  run: (context: { clearPromptOnDone: boolean; signal: AbortSignal }) => Promise<T>,
  answeredLine: (answer: T) => { readonly answer: string; readonly message: string } | undefined,
  signal?: AbortSignal,
): Promise<StepPromptResult<T>> {
  const controller = new AbortController();
  const onKeypress = (_text: string, key?: { readonly name?: string }) => {
    if (key?.name === 'escape') {
      controller.abort(ESCAPE_REASON);
    }
  };
  const onAbort = () => controller.abort(signal?.reason);

  if (signal?.aborted) {
    onAbort();
  }

  signal?.addEventListener('abort', onAbort);
  // @inquirer ya emite keypress sobre stdin; llamarlo de nuevo no hace nada.
  emitKeypressEvents(process.stdin);
  process.stdin.on('keypress', onKeypress);

  try {
    const answer = await run({ clearPromptOnDone: true, signal: controller.signal });
    const line = answeredLine(answer);

    if (line) {
      writeAnsweredLine(line.message, line.answer);
    }

    return { answer };
  } catch (error) {
    if (!(error instanceof Error && error.name === 'AbortPromptError')) {
      throw error;
    }

    return controller.signal.reason === ESCAPE_REASON ? { answer: BACK } : { aborted: true };
  } finally {
    process.stdin.off('keypress', onKeypress);
    signal?.removeEventListener('abort', onAbort);
  }
}

function choiceName<T>(choices: ReadonlyArray<Choice<T> | Separator>, answer: Back | T): string {
  if (answer === BACK) {
    return BACK_CHOICE.name;
  }

  const chosen = choices.find((item): item is Choice<T> => !Separator.isSeparator(item) && item.value === answer);

  return chosen?.short ?? chosen?.name ?? '';
}

/**
 * Para redibujar la misma lista igual que la dejo quien la usaba (por ejemplo, cuando termina una carga): lo escrito
 * con que arranca y donde avisar lo escrito y la marcada despues de cada tecla.
 */
export interface ListStepOptions<T> {
  /** Escribir filtra: solo en las listas de datos (ver `chooseOne`). */
  readonly filter?: boolean;
  readonly initialTerm?: string;
  readonly onChange?: (state: ListSelectState<Back | T>) => void;
}

export type { ListSelectKey, ListSelectState } from './list-select';

async function selectStep<T>(
  message: string,
  choices: ReadonlyArray<Choice<T> | Separator>,
  defaultValue: Back | T | undefined,
  pageSize: number,
  options: ListStepOptions<T> & { readonly signal?: AbortSignal } = {},
) {
  const { signal, ...state } = options;

  return runStepPrompt(
    (context) =>
      listSelect<T, Back>(
        {
          ...state,
          back: { label: BACK_CHOICE.name, value: BACK },
          choices,
          default: defaultValue,
          message,
          pageSize,
          theme: stepTheme(),
        },
        context,
      ),
    (answer) => ({ answer: choiceName(choices, answer), message }),
    signal,
  );
}

/**
 * Como chooseOne, con una opcion "← Volver" al final para el motor de pasos (Esc hace lo mismo).
 * Acepta separadores entre opciones.
 */
export async function chooseStep<T>(
  message: string,
  choices: ReadonlyArray<Choice<T> | Separator>,
  /** La marcada al empezar; `BACK`, "← Volver". */
  defaultValue?: Back | T,
  pageSize = 12,
  options: ListStepOptions<T> = {},
): Promise<Back | T> {
  const result = await selectStep(message, choices, defaultValue, pageSize, options);

  // Sin signal externo, solo Esc aborta, y eso ya vuelve como BACK.
  return 'answer' in result ? result.answer : BACK;
}

/** Borra la linea de la ultima respuesta ("✔ pregunta respuesta"), para redibujar la misma lista en su lugar. */
export function eraseLastAnswer(): void {
  if (process.stdout.isTTY) {
    process.stdout.write('\u001B[1A\u001B[2K\r');
  }
}

export type LoadingResult<T, L> = { readonly answer: Back | T } | { readonly loaded: L };

/**
 * Muestra la lista mientras `loading` esta en curso (por ejemplo, con "Cargando…" en lugar de un boton).
 * Si termina la carga, la lista desaparece sin dejar rastro y devuelve lo cargado; si antes se elige
 * una opcion (o Esc), devuelve esa respuesta.
 */
export async function chooseStepWhileLoading<T, L>(
  message: string,
  choices: ReadonlyArray<Choice<T> | Separator>,
  defaultValue: Back | T | undefined,
  pageSize: number,
  loading: Promise<L>,
  options: ListStepOptions<T> = {},
): Promise<LoadingResult<T, L>> {
  const loaded = new AbortController();
  const stop = () => loaded.abort();

  loading.then(stop, stop);

  const result = await selectStep(message, choices, defaultValue, pageSize, { ...options, signal: loaded.signal });

  return 'answer' in result ? result : { loaded: await loading };
}

/**
 * La ruta de un archivo: se escribe, se pega o se arrastra, y escribiendo desde la carpeta personal sugiere carpetas y
 * archivos, los de `extensions` primero (Tab completa, `pathInput`). Devuelve la ruta absoluta; Esc, BACK. `validate`
 * recibe la ruta absoluta y su error se ve debajo del campo.
 */
export async function askPathStep(
  message: string,
  options: { readonly extensions: readonly string[]; readonly validate?: (path: string) => string | true },
): Promise<Back | string> {
  const question = textQuestion(message);
  const result = await runStepPrompt(
    (context) =>
      pathInput(
        {
          escapeLabel: 'volver',
          extensions: options.extensions,
          message: question,
          theme: textTheme(),
          validate: options.validate,
        },
        context,
      ),
    (answer) => ({ answer, message: question }),
  );

  return !('answer' in result) || result.answer === BACK ? BACK : result.answer;
}

export interface TextStepOptions {
  readonly defaultValue?: string;
  /** Aclaracion que se ve solo mientras se responde, como `SKIP_HINT`; la respuesta queda con `message` solo. */
  readonly hint?: string;
  /**
   * Lo que se habia escrito, al volver a la pregunta: arranca escrito y se puede editar o borrar. Borrado entero, el
   * campo queda vacio, o con `defaultValue` como la primera vez si hay (Backspace lo descarta). Vacio, la pregunta
   * arranca como la primera vez.
   */
  readonly previousAnswer?: string;
  /** Lo que dice la ayuda que hace Esc, si no es volver. */
  readonly escapeLabel?: string;
  readonly validate?: (value: string) => string | true;
  /**
   * Lo que se puede escribir, corto: atenuado dentro del campo vacio (`textInput`), sin color entre parentesis. No se
   * ve con un valor por defecto ni con algo escrito, Enter no lo acepta y no queda en la linea de respuesta.
   */
  readonly inputHelp?: string;
  /** Lo que muestra la linea "✔ pregunta respuesta" para una respuesta valida: por ejemplo, la fecha resuelta. */
  readonly answered?: (answer: string) => string;
  /**
   * Con esto, Tab deja la pregunta por otra cosa ("cargar ítems…"): lo dice la línea de ayuda, queda como respuesta y
   * devuelve `TAB_ANSWER`.
   */
  readonly tab?: string;
}

/** "[tab] para cargar ítems • [esc] para volver", la línea atenuada debajo de una pregunta de texto. */
function textStepHelp({ escapeLabel, tab }: TextStepOptions): string {
  const escape = escapeLabel ? `[esc] para ${escapeLabel}` : ESCAPE_HELP;

  return tab ? `[tab] para ${tab}${keysHelpSeparator()}${escape}` : escape;
}

/**
 * Como askText, pero Esc (o escribir "<") vuelve al paso anterior, con la ayuda de Esc en una linea debajo y
 * `inputHelp` como placeholder (`textInput`).
 */
export async function askTextStep(message: string, options: TextStepOptions = {}): Promise<Back | string> {
  const question = textQuestion(message);
  const previousAnswer = options.previousAnswer?.trim() || undefined;
  const result = await runStepPrompt(
    (context) =>
      textInput(
        {
          default: options.defaultValue,
          help: textStepHelp(options),
          tab: options.tab !== undefined,
          initial: previousAnswer,
          message: textQuestion(message, options.hint),
          placeholder: options.inputHelp,
          theme: textTheme(),
          validate: (value) => (value.trim() === BACK_TEXT ? true : (options.validate?.(value) ?? true)),
        },
        context,
      ),
    (answer) => ({
      answer:
        answer === TAB_ANSWER
          ? (options.tab ?? '')
          : options.answered && answer.trim() !== BACK_TEXT
            ? options.answered(answer.trim())
            : answer.trim(),
      message: question,
    }),
  );

  if (!('answer' in result) || result.answer === BACK) {
    return BACK;
  }

  if (result.answer === TAB_ANSWER) {
    return TAB_ANSWER;
  }

  const answer = result.answer.trim();

  return answer === BACK_TEXT ? BACK : answer;
}

/** Una contraseña: no se ve al escribirla ni queda en la respuesta. Esc vuelve; `<` no, porque puede ser parte de ella. */
export async function askSecretStep(
  message: string,
  { validate }: Pick<TextStepOptions, 'validate'> = {},
): Promise<Back | string> {
  const question = textQuestion(message);
  const result = await runStepPrompt(
    (context) =>
      textInput({ help: ESCAPE_HELP, message: question, secret: true, theme: textTheme(), validate }, context),
    () => ({ answer: 'escrita (no se muestra)', message: question }),
  );

  return !('answer' in result) || result.answer === BACK ? BACK : result.answer.trim();
}

/**
 * Seleccion multiple: espacio marca, Enter confirma (sin marcar nada tambien vale). Tiene un boton "← Volver" al
 * final para el motor de pasos: Enter sobre el (o Esc) vuelve al paso anterior. `hint` es una linea atenuada debajo de
 * la lista, una sola vez y no por fila.
 */
export async function chooseManyStep<T>(
  message: string,
  choices: ReadonlyArray<Choice<T>>,
  selected: readonly T[] = [],
  options: { readonly hint?: string } = {},
): Promise<Back | T[]> {
  const result = await runStepPrompt(
    (context) =>
      multiSelect<T>(
        {
          backLabel: BACK_CHOICE.name,
          choices,
          hint: options.hint,
          message,
          pageSize: 12,
          selected,
          theme: stepTheme(),
        },
        context,
      ),
    (answer) => ({
      answer:
        answer === BACK
          ? BACK_CHOICE.name
          : choices
              .filter((choice) => answer.includes(choice.value))
              .map((choice) => choice.short ?? choice.name)
              .join(', '),
      message,
    }),
  );

  return 'answer' in result ? result.answer : BACK;
}

export interface EditRowsOptions {
  /** La fila para agregar una mas, por ejemplo "+ Agregar ítem". */
  readonly addLabel: string;
  /** Las filas que quedan como minimo, y por que, si se intenta borrar de mas. */
  readonly minRows: number;
  readonly minRowsNotice: string;
}

/** "1 para modificar, 1 para borrar y uno nuevo", o "sin cambios": lo que queda en la linea de la respuesta. */
function describeRowEdits(edits: RowEdits): string {
  const parts = [
    edits.edit.length > 0 ? `${edits.edit.length} para modificar` : undefined,
    edits.remove.length > 0 ? `${edits.remove.length} para borrar` : undefined,
    edits.save ? `${edits.save.length} para guardar` : undefined,
    edits.add ? 'uno nuevo' : undefined,
  ].filter((part): part is string => part !== undefined);

  return parts.length === 0 ? 'sin cambios' : joinWithAnd(parts);
}

/**
 * Lo que la lista con acciones suma a una lista comun, en el peor caso (9): la linea en blanco y el boton de agregar,
 * la linea en blanco despues de "Volver" y la de antes de la ayuda, el detalle de la fila partido en dos lineas en una
 * terminal angosta, lo marcado, el aviso y el titulo partido en dos lineas. Asi "Volver" no queda fuera de pantalla.
 *
 * @internal Exportado para los tests.
 */
export const ROW_ACTIONS_EXTRA_LINES = 9;

/**
 * Lista con acciones por fila (`rowActionsList`): espacio marca para modificar, Backspace para borrar y Enter aplica,
 * con la fila de agregar. Esc o "← Volver" vuelven al paso anterior.
 */
export async function editRowsStep(
  message: string,
  rows: RowActionsListConfig['rows'],
  options: EditRowsOptions,
): Promise<Back | RowEdits> {
  const result = await runStepPrompt(
    (context) =>
      rowActionsList(
        {
          ...options,
          backLabel: BACK_CHOICE.name,
          message,
          pageSize: fitPageSize(rows.length, { extraLines: ROW_ACTIONS_EXTRA_LINES }),
          rows,
          theme: stepTheme(),
        },
        context,
      ),
    (answer) => ({ answer: answer === BACK ? BACK_CHOICE.name : describeRowEdits(answer), message }),
  );

  return 'answer' in result ? result.answer : BACK;
}

export type { FilterListRow } from './filter-list';

interface FilterListOptions<T> {
  readonly defaultValue?: T;
  readonly header?: string;
  readonly help?: string;
  /** Por defecto, las filas que entran en la terminal (`fitPageSize`). */
  readonly pageSize?: number;
}

/** La linea "✔ pregunta respuesta" de una lista que se filtra: lo que deja la fila elegida, o "Volver". */
function filterListAnsweredLine<T>(
  message: string,
  rows: ReadonlyArray<FilterListRow<T>>,
  answer: T | undefined,
): { readonly answer: string; readonly message: string } {
  if (answer === undefined) {
    return { answer: BACK_CHOICE.name, message };
  }

  const row = rows.find((item) => item.value === answer);

  return { answer: row?.short ?? row?.label.replace(/\s+/g, ' ').trim() ?? '', message };
}

/** La fila elegida en una lista que se filtra; Esc o "Volver" (que la cierra sin fila), BACK. */
function filterListChoice<T>(result: { readonly aborted: true } | { readonly answer: Back | T | undefined }): Back | T {
  return 'answer' in result && result.answer !== undefined ? result.answer : BACK;
}

/** Lineas que una lista que se filtra suma a las de cualquier lista: "Filtrar:", su linea en blanco, encabezado y cuenta. */
export const FILTER_LIST_EXTRA_LINES = 4;

/**
 * Elegir de una lista que se filtra escribiendo (por ejemplo "eur" o "060" para el euro) y se desplaza con las
 * flechas. Esc vuelve al paso anterior.
 */
export async function chooseFromFilterList<T>(
  message: string,
  rows: ReadonlyArray<FilterListRow<T>>,
  options: FilterListOptions<T>,
): Promise<Back | T> {
  const result = await runStepPrompt(
    (context) =>
      filterList<T>(
        {
          back: BACK_CHOICE.name,
          default: options.defaultValue,
          header: options.header,
          help: options.help,
          message,
          mode: 'elegir',
          pageSize: options.pageSize ?? fitPageSize(rows.length, { extraLines: FILTER_LIST_EXTRA_LINES }),
          rows,
          theme: stepTheme(),
        },
        context,
      ),
    (answer) => filterListAnsweredLine(message, rows, answer),
  );

  return filterListChoice(result);
}

/** Una tabla larga para mirar: se filtra escribiendo y se desplaza con las flechas. Enter o Esc la cierran. */
export async function browseFilterList(
  message: string,
  rows: readonly string[],
  options: Omit<FilterListOptions<string>, 'defaultValue' | 'pageSize'> & { readonly pageSize: number },
): Promise<void> {
  await runStepPrompt(
    (context) =>
      filterList<string>(
        {
          back: BACK_CHOICE.name,
          header: options.header,
          help: options.help,
          message,
          mode: 'ver',
          pageSize: options.pageSize,
          rows: rows.map((label) => ({ label, value: label })),
          theme: stepTheme(),
        },
        context,
      ),
    () => undefined,
  );
}

/**
 * Un contenido en bloques para mirar, que se recorren con ← y → (`render` dibuja cada uno). Con `views`, cada bloque
 * se recorre por dentro antes de pasar al siguiente, como las columnas que no entran. Enter o Esc lo cierran y no
 * deja rastro en pantalla.
 */
export async function browseBlocks<B extends string, V = never>(
  message: string,
  blocks: readonly B[],
  render: (block: B, view?: V) => string,
  keys: ReadonlyArray<readonly [key: string, action: string]>,
  views?: BlockPagerViews<B, V>,
): Promise<void> {
  await runStepPrompt(
    (context) =>
      blockPager<B, V>(
        {
          blocks,
          help: keys
            .map(([key, action]) => `${bold(key)} ${colorize(action, 'muted')}`)
            .join(colorize(keysHelpSeparator(), 'muted')),
          message,
          render,
          theme: stepTheme(),
          views,
        },
        context,
      ),
    () => undefined,
  );
}

/**
 * La vista del lote de `--cargar`: un comprobante por vez, para sacar los que no se emiten. Devuelve el lugar en el
 * archivo de los que quedan, o `false` con Esc. En el asistente (`editable`), también editar uno.
 */
export async function reviewBatchPanels(
  items: readonly BatchReviewItem[],
  options: Pick<BatchReviewConfig, 'current' | 'editable' | 'kept' | 'sheetRows'> = {},
): Promise<BatchReviewAnswer> {
  const config = { ...options, items };

  return openPrompt((signal) => (signal ? batchReviewPrompt(config, { signal }) : batchReviewPrompt(config)));
}

/**
 * El resultado de un lote: un comprobante por vez, con sus avisos y problemas debajo, hasta que se cierra con Enter o
 * Esc. No deja nada en pantalla. `onTallPage`: alguno salió más alto que la terminal.
 */
export async function showBatchResultPanels(items: readonly BatchReviewItem[], onTallPage?: () => void): Promise<void> {
  const config = { items, mode: 'result', onTallPage } as const;

  await openPrompt((signal) => (signal ? batchReviewPrompt(config, { signal }) : batchReviewPrompt(config)));
}

/**
 * Las escenas de `arcli storybook`, una por vez, hasta que se cierra con q,
 * Esc o Enter. No deja nada en pantalla.
 */
export async function showStorybookScenes(items: readonly BatchReviewItem[]): Promise<void> {
  const config = { items, mode: 'scenes' } as const;

  await openPrompt((signal) => (signal ? batchReviewPrompt(config, { signal }) : batchReviewPrompt(config)));
}

export interface ChooseOrTypeStepOptions<T> {
  /**
   * `false`: sin la fila "← Volver", para una pregunta sin paso anterior (la condicion de venta del PDF). Esc sigue
   * devolviendo `BACK`.
   */
  readonly backRow?: boolean;
  /**
   * La primera fila de una pregunta opcional (`optional`): dice que pasa si se deja vacia, por ejemplo "Sin CUIT del
   * país (solo ID impositivo)". Arranca marcada si no hay `previous`, y elegirla devuelve `undefined`. Por defecto,
   * "Omitir".
   */
  readonly emptyLabel?: string;
  /** Fila de encabezado fija arriba de la lista (CÓDIGO, PAÍS…), como `chooseFromFilterList`. */
  readonly header?: string;
  readonly help?: string;
  /**
   * Lo que aclara la pregunta de texto cuando no hay filas (ARCA no devolvio la tabla), por ejemplo "(Enter para no
   * informarla)". En una opcional, por defecto `SKIP_HINT`.
   */
  readonly hint?: string;
  /** Se puede dejar sin valor: suma la fila de `emptyLabel`. Si no, Enter con el filtro vacio elige la primera fila. */
  readonly optional?: boolean;
  /** Por defecto, las filas que entran en la terminal (`fitPageSize`). */
  readonly pageSize?: number;
  /** Convierte lo escrito (ya validado) en el valor del paso, cuando no se elige una fila. */
  readonly parse: (text: string) => T;
  /**
   * Texto libre con sugerencias (la forma de pago, la condicion de venta): lo escrito que no es exactamente una fila se
   * usa tal cual con Enter ("Usar lo escrito" arranca marcada), y las sugerencias que coinciden quedan para las
   * flechas. Sin esto, en una tabla o un codigo (pais, actividad, moneda), Enter elige la primera que coincide.
   */
  readonly preferTyped?: boolean;
  /** Lo respondido antes: si es una fila, arranca marcada; si no, arranca escrito (`String(previous)`). */
  readonly previous?: T;
  /**
   * Obligatoria sin un valor por defecto razonable, como un dato fiscal: sin `previous`, arranca sin fila marcada y
   * Enter con el filtro vacio muestra este error en lugar de elegir la primera.
   */
  readonly requireChoice?: string;
  /** Valida lo escrito, como `askTextStep`. Una fila elegida no pasa por aca. */
  readonly validate?: (text: string) => string | true;
}

/** Lo que devuelve la lista de `chooseOrTypeStep`: una fila, lo escrito o la fila de "sin valor". */
type ChooseOrTypeAnswer<T> = { readonly row: T } | { readonly text: string } | { readonly empty: true };

/** Lo que `chooseOrTypeStep` suma a una lista que se filtra: la fila "Usar lo escrito" y la linea del error. */
const TYPED_EXTRA_LINES = 2;
/** La ayuda debajo de la lista y su linea en blanco. */
const HELP_LINES = 2;

/** "Usar lo escrito: Mercado Pago", la fila que usa lo escrito en lugar de una de la lista. */
function typedRowLabel(term: string): string {
  return `Usar lo escrito: ${term}`;
}

/**
 * Sin filas (por ejemplo, ARCA no devolvio la tabla), una pregunta de texto validada, como `askTextStep`. Si es
 * opcional, vacio devuelve `undefined`.
 */
async function typeWithoutRows<T>(message: string, options: ChooseOrTypeStepOptions<T>): Promise<Back | T | undefined> {
  const answer = await askTextStep(message, {
    hint: options.hint ?? (options.optional ? SKIP_HINT : undefined),
    previousAnswer: options.previous === undefined ? undefined : String(options.previous),
    validate: (text) => (options.optional && !text.trim() ? true : (options.validate?.(text) ?? true)),
  });

  if (answer === BACK) {
    return BACK;
  }

  return options.optional && !answer.trim() ? undefined : options.parse(answer.trim());
}

/**
 * Elegir de una lista que se filtra escribiendo o usar lo escrito (TUI-35): con algo escrito que no es exactamente una
 * fila, debajo de las que coinciden aparece "Usar lo escrito: …", que valida con `validate` y convierte con `parse`.
 * Enter elige la marcada: la fila que es exactamente lo escrito; si no hay, la primera que coincide (o lo escrito, con
 * `preferTyped`); con el filtro vacio, la de `previous` o la primera (en una opcional, la de `emptyLabel`, que devuelve
 * `undefined`). Con un `previous` que no es una fila, arranca escrito y marcado "Usar lo escrito".
 * Sin filas, es una pregunta de texto. Esc y "Volver" vuelven al paso anterior.
 */
export function chooseOrTypeStep<T>(
  message: string,
  rows: ReadonlyArray<FilterListRow<T>>,
  options: ChooseOrTypeStepOptions<T> & { readonly optional?: false },
): Promise<Back | T>;
export function chooseOrTypeStep<T>(
  message: string,
  rows: ReadonlyArray<FilterListRow<T>>,
  options: ChooseOrTypeStepOptions<T>,
): Promise<Back | T | undefined>;
export async function chooseOrTypeStep<T>(
  message: string,
  rows: ReadonlyArray<FilterListRow<T>>,
  options: ChooseOrTypeStepOptions<T>,
): Promise<Back | T | undefined> {
  if (rows.length === 0) {
    return typeWithoutRows(message, options);
  }

  const question = textQuestion(message);
  const emptyLabel = options.emptyLabel ?? SKIP_ROW;
  const listed: Array<FilterListRow<ChooseOrTypeAnswer<T>>> = [
    // Solo con el filtro vacio: lo escrito busca un valor, no "sin valor".
    ...(options.optional ? [{ label: emptyLabel, unfilteredOnly: true, value: { empty: true } as const }] : []),
    ...rows.map((row) => ({ ...row, value: { row: row.value } })),
  ];
  const previousRow = listed.find((row) => 'row' in row.value && row.value.row === options.previous);
  const initialTerm = options.previous !== undefined && !previousRow ? String(options.previous) : undefined;
  const result = await runStepPrompt(
    (context) =>
      filterList<ChooseOrTypeAnswer<T>>(
        {
          back: options.backRow === false ? undefined : BACK_CHOICE.name,
          default: previousRow?.value,
          header: options.header,
          help: options.help,
          initialTerm,
          message: question,
          mode: 'elegir',
          requireChoice: options.requireChoice,
          pageSize:
            options.pageSize ??
            fitPageSize(listed.length, {
              extraLines: FILTER_LIST_EXTRA_LINES + TYPED_EXTRA_LINES + (options.help ? HELP_LINES : 0),
            }),
          rows: listed,
          theme: stepTheme(),
          typed: {
            label: typedRowLabel,
            preferred: options.preferTyped,
            validate: options.validate,
            value: (term) => ({ text: term.trim() }),
          },
        },
        context,
      ),
    (answer) =>
      answer !== undefined && 'text' in answer
        ? { answer: answer.text, message: question }
        : filterListAnsweredLine(question, listed, answer),
  );
  const answer = filterListChoice(result);

  if (answer === BACK) {
    return BACK;
  }

  if ('empty' in answer) {
    return undefined;
  }

  return 'row' in answer ? answer.row : options.parse(answer.text);
}
