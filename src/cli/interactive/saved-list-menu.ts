import type { Separator } from '@inquirer/core';

import { BACK, type Back } from '../../modules/interactive/wizard';
import { noticePanel, withIcon, writeTerminalOutput } from '../../ui';
import { ResentSignalError } from '../interruption';

import type { FilterListRow } from './filter-list';
import { type Choice, chooseFromFilterList, chooseOne, confirm, isPromptCancellation } from './prompts';
import { showAssistantError } from './show-assistant-error';

/*
 * Lo que comparten los menús del asistente: el menú de opciones (Configuración, Certificados, Datos locales, Consultas,
 * Clientes y Cuentas bancarias), que recuerda la última, sigue después de un error y vuelve con "Volver"; y la lista
 * con búsqueda de lo guardado, que abre la ficha de lo elegido y, al volver, se muestra de nuevo con eso marcado.
 */

type MenuChoices<O> = ReadonlyArray<Choice<O> | Separator>;

interface OptionMenuSettings {
  /** El texto del botón para salir; sin él, "Volver". */
  readonly backLabel?: string;
  /** Lo que se muestra arriba de la pregunta cada vez, como el estado de los certificados. Su error sale del menú. */
  readonly before?: () => void;
}

/**
 * El menú de opciones: pregunta, corre la elegida y vuelve a preguntar, con la última marcada. `choices` como función
 * se arma de nuevo cada vez. `run` devuelve `true` para salir del menú (Clientes, después de emitir); "Volver" o Esc
 * también salen. Un error de `run` se muestra y se sigue en el menú; Ctrl+C sale, y con la segunda señal el proceso
 * está por terminar: no se escribe nada más.
 */
export async function runOptionMenu<O extends string>(
  message: string,
  choices: (() => MenuChoices<O>) | MenuChoices<O>,
  run: (option: O) => Promise<boolean | void>,
  { backLabel = 'Volver', before }: OptionMenuSettings = {},
): Promise<void> {
  let last: O | undefined;

  for (;;) {
    before?.();

    const option = await chooseOne<Back | O>(
      message,
      [...(typeof choices === 'function' ? choices() : choices)],
      last,
      { back: { label: withIcon('back', backLabel), value: BACK }, escapeValue: BACK },
    );

    if (option === BACK) {
      return;
    }

    last = option;

    try {
      if ((await run(option)) === true) {
        return;
      }
    } catch (error) {
      if (isPromptCancellation(error) || error instanceof ResentSignalError) {
        throw error;
      }

      await showAssistantError(error);
    }
  }
}

/** Cómo es la lista de `browseSavedList`. */
interface SavedListOptions<T, S> {
  /** Qué hace "Sí, agregar" cuando no hay nada guardado; lo que devuelve sale de la lista. */
  readonly add: () => Promise<S | undefined>;
  /** Cómo se llama lo guardado en "¿Agregás uno ahora?" (`un cliente`, `una cuenta`). */
  readonly addLabel: string;
  /** Lo que se dice si no hay nada guardado. */
  readonly emptyNotice: string;
  /** Lo que se busca, debajo de la lista. */
  readonly help: string;
  /** Qué identifica a cada una, para volver a marcar la última. */
  readonly keyOf: (item: T) => string;
  /** Lo guardado ahora, que se lee de nuevo cada vez que se muestra la lista. */
  readonly load: () => Promise<readonly T[]> | readonly T[];
  /** La ficha de la elegida y sus acciones; si devuelve algo, la lista termina con eso. */
  readonly open: (item: T) => Promise<S | undefined>;
  readonly question: string;
  readonly rows: (items: readonly T[]) => Array<FilterListRow<T>>;
}

/** Sin nada guardado: lo dice y ofrece agregar; lo que devuelve `add`, o `undefined` al volver. */
export async function offerToAdd<S>({
  add,
  addLabel,
  emptyNotice,
}: Pick<SavedListOptions<never, S>, 'add' | 'addLabel' | 'emptyNotice'>): Promise<S | undefined> {
  writeTerminalOutput(noticePanel(emptyNotice, 'muted'));

  return (await confirm(`¿Agregás ${addLabel} ahora?`, `Sí, agregar ${addLabel}`, 'No, volver')) ? add() : undefined;
}

/**
 * La lista con búsqueda de lo guardado: elegir una abre su ficha y, al volver, la lista de nuevo (con lo que haya
 * cambiado y la última marcada). Sin nada guardado, lo dice y ofrece agregar; si ya se había elegido una y se
 * eliminó la última, vuelve sin preguntar. Devuelve lo que pidió `open` o `add`, o `undefined` al volver.
 */
export async function browseSavedList<T, S>(options: SavedListOptions<T, S>): Promise<S | undefined> {
  let marked: string | undefined;

  for (;;) {
    const items = await options.load();

    if (items.length === 0) {
      if (marked !== undefined) {
        return undefined;
      }

      return offerToAdd(options);
    }

    const chosen = await chooseFromFilterList(options.question, options.rows(items), {
      defaultValue: items.find((item) => options.keyOf(item) === marked),
      help: options.help,
    });

    if (chosen === BACK) {
      return undefined;
    }

    marked = options.keyOf(chosen);

    const result = await options.open(chosen);

    if (result !== undefined) {
      return result;
    }
  }
}
