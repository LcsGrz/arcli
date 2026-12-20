import { BACK, type Back } from '../../modules/interactive/wizard';
import { noticePanel, withIcon, writeTerminalOutput } from '../../ui';

import type { FilterListRow } from './filter-list';
import { type Choice, chooseFromFilterList, chooseOne, confirm } from './prompts';

/*
 * Lo que comparten los menús de lo guardado del asistente (Clientes y Cuentas bancarias): un menú de opciones que
 * recuerda la última y vuelve con "Volver", y la lista con búsqueda que abre la ficha de lo elegido y, al volver, se
 * muestra de nuevo con eso marcado.
 */

/**
 * El menú de opciones: pregunta, corre la elegida y vuelve a preguntar, con la última marcada. `run` devuelve `true`
 * para salir del menú (Clientes, después de emitir). "Volver" o Esc salen.
 */
export async function runOptionMenu<O extends string>(
  message: string,
  choices: ReadonlyArray<Choice<O>>,
  run: (option: O) => Promise<boolean | void>,
): Promise<void> {
  let last: O | undefined;

  for (;;) {
    const option = await chooseOne<Back | O>(message, [...choices], last, {
      back: { label: withIcon('back', 'Volver'), value: BACK },
      escapeValue: BACK,
    });

    if (option === BACK) {
      return;
    }

    last = option;

    if ((await run(option)) === true) {
      return;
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

      writeTerminalOutput(noticePanel(options.emptyNotice, 'muted'));

      return (await confirm(`¿Agregás ${options.addLabel} ahora?`, `Sí, agregar ${options.addLabel}`, 'No, volver'))
        ? options.add()
        : undefined;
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
