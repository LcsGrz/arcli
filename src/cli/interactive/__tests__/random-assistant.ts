import { Separator } from '@inquirer/core';
import * as fc from 'fast-check';
import { isDeepStrictEqual } from 'node:util';

import type { RowEdits } from '../../../modules/interactive/row-marks';
import { BACK } from '../../../modules/interactive/wizard';
import { type RowActionsListRow, stripAnsi } from '../../../ui';
import { EDIT_DATA } from '../emission-prompt';
import type { Choice, EditRowsOptions, FilterListRow, TextStepOptions } from '../prompts';
import { textQuestion } from '../text-question';

import { chooseOrTypeInitialTerm, type ChooseOrTypeStepOptions, enterOnChooseOrType } from './script';

/**
 * Asistente al azar para los tests de propiedades del navegador (NAV-0): reemplaza a `../prompts` y responde como una
 * persona que no sabe lo que quiere. Con probabilidad `backRate` aprieta Esc; en una lista elige cualquier opcion
 * habilitada; en la seleccion multiple marca un subconjunto; en un texto escribe un valor de la tabla `answers` segun
 * la pregunta y, si el validador lo rechaza, prueba otro (como el prompt real, que no sale del paso hasta que valida).
 * Todo sale de `g` (`fc.gen()`), asi fast-check reduce el contraejemplo y lo repite con la semilla.
 *
 * Una pregunta sin fila en la tabla falla con su texto: el arnes depende del texto de las preguntas, a proposito.
 */

/** Lo que pregunto el flujo y lo que respondio el asistente, en orden. */
export type PromptEvent =
  | {
      readonly answer: unknown;
      readonly choices: ReadonlyArray<Choice<unknown>>;
      readonly kind: 'list';
      readonly message: string;
    }
  | {
      readonly answer: unknown;
      readonly choices: ReadonlyArray<Choice<unknown>>;
      readonly kind: 'many';
      readonly message: string;
      /** Lo que arranco marcado. */
      readonly selected: readonly unknown[];
    }
  | {
      readonly answer: string | typeof BACK;
      readonly kind: 'text';
      readonly message: string;
      readonly previousAnswer?: string;
    }
  | {
      readonly answer: RowEdits | typeof BACK;
      readonly kind: 'rows';
      readonly message: string;
      readonly rows: ReadonlyArray<Omit<RowActionsListRow, 'mark'>>;
    };

/** Una fila de la tabla de textos: la pregunta y los valores que se pueden escribir. */
export type TextAnswers = ReadonlyArray<readonly [RegExp, fc.Arbitrary<string>]>;

/** Se paso del tope de preguntas: la corrida no cuenta (no es un error del flujo). */
export class PromptLimitReached extends Error {}

interface RandomAssistantOptions {
  readonly answers: TextAnswers;
  /** Probabilidad de Esc en cada pregunta, en porcentaje. */
  readonly backPercent: number;
  /**
   * "No, editar datos" en "¿Emitimos?" (TUI-29), si la ofrece: con probabilidad `percent` y como mucho `max` veces por
   * corrida. Sin esto, "¿Emitimos?" siempre es "No, dejar sin emitir".
   */
  readonly edits?: { readonly max: number; readonly percent: number };
  /** Opciones de lista que no elige nunca (por nombre). */
  readonly excludeChoices?: RegExp;
  readonly maxPrompts: number;
}

/** Las respuestas fijas: nunca emite ni guarda nada en la config. */
const FIXED_LIST_ANSWERS: ReadonlyArray<readonly [RegExp, unknown]> = [
  [/^¿Emitimos/, false],
  [/^¿Guardamos/, false],
];

/** La lista de "No, editar datos" (TUI-29). */
const EDIT_LIST = /^¿Qué datos cambiamos/;

/** Opciones de las listas de comprobantes que abren otra pantalla fuera del flujo (cargar mas, a mano). */
const PICKER_VALUES: ReadonlySet<unknown> = new Set(['a-mano', 'cargar-mas']);

/** Un indice de 0 a `size - 1`, todos igual de probables. */
const unbiasedIndex = (size: number) => fc.noBias(fc.integer({ max: size - 1, min: 0 }));

const plain = (text: string) => stripAnsi(text).replace(' (nuevo)', '');

export function createRandomAssistant(g: fc.GeneratorValue, options: RandomAssistantOptions) {
  const events: PromptEvent[] = [];
  let prompts = 0;
  let edits = 0;

  function count(message: string): void {
    prompts += 1;

    if (prompts > options.maxPrompts) {
      throw new PromptLimitReached(`Mas de ${options.maxPrompts} preguntas (la ultima, "${message}")`);
    }
  }

  // Sin el sesgo de fast-check hacia los valores chicos: si no, Esc y la primera opcion salen casi siempre.
  const percent = () => g(unbiasedIndex, 100);
  // Quien vuelve para cambiar algo suele volver varias preguntas seguidas: despues de un Esc, hasta tres mas.
  let pendingBacks = 0;
  // Esc en la primera pregunta sale del flujo sin preguntar nada: no prueba nada.
  const goesBack = (): boolean => {
    if (prompts <= 1) {
      return false;
    }

    if (pendingBacks > 0) {
      pendingBacks -= 1;

      return true;
    }

    if (percent() >= options.backPercent) {
      return false;
    }

    pendingBacks = g(unbiasedIndex, 4);

    return true;
  };

  async function chooseStep<T>(
    message: string,
    allChoices: ReadonlyArray<Choice<T> | Separator>,
  ): Promise<T | typeof BACK> {
    count(message);

    const choices = allChoices.filter((item): item is Choice<T> => !Separator.isSeparator(item));
    const editable = /^¿Emitimos/.test(message) && choices.some((choice) => choice.value === EDIT_DATA);

    // Solo se tira el dado si la opcion esta: sin ella, la corrida sale igual que antes de TUI-29.
    if (editable && options.edits && edits < options.edits.max && percent() < options.edits.percent) {
      edits += 1;
      events.push({ answer: EDIT_DATA, choices, kind: 'list', message });

      return EDIT_DATA as T;
    }

    const fixed = FIXED_LIST_ANSWERS.find(([question]) => question.test(message));

    if (fixed) {
      events.push({ answer: fixed[1], choices, kind: 'list', message });

      return fixed[1] as T;
    }

    const selectable = choices.filter(
      (choice) =>
        !choice.disabled &&
        !PICKER_VALUES.has(choice.value) &&
        !(options.excludeChoices && options.excludeChoices.test(plain(choice.name))),
    );
    const answer =
      selectable.length === 0 || goesBack()
        ? BACK
        : (selectable[g(unbiasedIndex, selectable.length)] as Choice<T>).value;

    events.push({ answer, choices, kind: 'list', message });

    return answer;
  }

  async function chooseManyStep<T>(
    message: string,
    choices: ReadonlyArray<Choice<T>>,
    selected: readonly T[] = [],
  ): Promise<T[] | typeof BACK> {
    count(message);

    if (EDIT_LIST.test(message)) {
      return chooseDataToEdit(message, choices, selected);
    }

    const answer = goesBack()
      ? BACK
      : choices
          .filter((choice) => !choice.disabled)
          .filter(() => percent() < 40)
          .map((choice) => choice.value);

    events.push({ answer, choices, kind: 'many', message, selected });

    return answer;
  }

  /**
   * "¿Qué datos cambiamos?": casi siempre uno o mas datos; a veces Esc o Enter sin marcar nada, que vuelven a
   * "¿Emitimos?" (TUI-29).
   */
  function chooseDataToEdit<T>(
    message: string,
    choices: ReadonlyArray<Choice<T>>,
    selected: readonly T[],
  ): T[] | typeof BACK {
    const roll = percent();
    let answer: T[] | typeof BACK;

    if (roll < 10) {
      answer = BACK;
    } else if (roll < 20) {
      answer = [];
    } else {
      const marked = choices.filter(() => percent() < 35).map((choice) => choice.value);

      answer =
        marked.length > 0 || choices.length === 0
          ? marked
          : [(choices[g(unbiasedIndex, choices.length)] as Choice<T>).value];
    }

    events.push({ answer, choices, kind: 'many', message, selected });

    return answer;
  }

  // Una lista con filtro es una lista: cualquier fila, o Esc.
  async function chooseFromFilterList<T>(
    message: string,
    rows: ReadonlyArray<FilterListRow<T>>,
  ): Promise<T | typeof BACK> {
    return chooseStep(
      message,
      rows.map((row) => ({ name: row.label, value: row.value })),
    );
  }

  /**
   * Tests primero (TUI-35): la lista donde tambien se escribe. La mitad de las veces elige una fila, como una lista; si
   * no, Enter con lo que arranca (vacio, o el `previous` escrito) o un valor de la tabla de textos, y el
   * componente lo resuelve como Enter (`enterOnChooseOrType`): la primera fila que coincide o lo escrito validado. Si
   * nada de lo que sabe escribir cierra la pregunta, vuelve. Queda como una pregunta de texto, con `previous` como lo
   * que arranco escrito o marcado, asi la invariante 4 mira que al volver arranque con lo respondido.
   */
  async function chooseOrTypeStep<T>(
    text: string,
    rows: ReadonlyArray<FilterListRow<T>>,
    typeOptions: ChooseOrTypeStepOptions<T>,
  ): Promise<T | typeof BACK | undefined> {
    const message = textQuestion(text);

    count(message);

    const previousAnswer = typeOptions.previous === undefined ? undefined : String(typeOptions.previous);
    const record = (answer: string | typeof BACK) => events.push({ answer, kind: 'text', message, previousAnswer });

    if (goesBack()) {
      record(BACK);

      return BACK;
    }

    if (rows.length > 0 && percent() < 50) {
      const row = rows[g(unbiasedIndex, rows.length)] as FilterListRow<T>;

      record(plain(row.label));

      return row.value;
    }

    const answers = options.answers.find(([question]) => question.test(message));
    const initial = chooseOrTypeInitialTerm(rows, typeOptions);
    // A veces Enter con lo que arranco; si no, escribe y, si nada cierra, prueba con lo que arranco.
    const candidates = [
      ...(g(fc.boolean) ? [initial] : []),
      ...(answers ? Array.from({ length: 4 }, () => g(() => answers[1])) : []),
      initial,
    ];

    for (const term of candidates) {
      const result = enterOnChooseOrType(rows, typeOptions, term);

      if ('value' in result) {
        record(term);

        return result.value;
      }
    }

    if (!answers && rows.length === 0) {
      throw new Error(`Pregunta sin fila en la tabla del asistente al azar: "${message}"`);
    }

    record(BACK);

    return BACK;
  }

  /**
   * El editor de filas (los items de la E): cada fila se marca para modificar o borrar al azar, sin borrar de mas (el
   * editor real no lo deja), y a veces agrega una. Casi siempre sin marcas, para que el camino llegue a la vista previa.
   */
  async function editRowsStep(
    message: string,
    rows: ReadonlyArray<Omit<RowActionsListRow, 'mark'>>,
    rowOptions: EditRowsOptions,
  ): Promise<RowEdits | typeof BACK> {
    count(message);

    let answer: RowEdits | typeof BACK = BACK;

    if (!goesBack()) {
      const edit: number[] = [];
      const remove: number[] = [];

      rows.forEach((_row, index) => {
        const roll = percent();

        if (roll < 15) {
          edit.push(index);
        } else if (roll < 25 && rows.length - remove.length - 1 >= rowOptions.minRows) {
          remove.push(index);
        }
      });

      answer = { add: percent() < 15, edit, remove };
    }

    events.push({ answer, kind: 'rows', message, rows });

    return answer;
  }

  async function askTextStep(text: string, textOptions: TextStepOptions = {}): Promise<string | typeof BACK> {
    const message = textQuestion(text);

    count(message);

    const record = (answer: string | typeof BACK) => {
      events.push({ answer, kind: 'text', message, previousAnswer: textOptions.previousAnswer });

      return answer;
    };

    if (goesBack()) {
      return record(BACK);
    }

    const row = options.answers.find(([question]) => question.test(message));

    if (!row) {
      throw new Error(`Pregunta sin fila en la tabla del asistente al azar: "${message}"`);
    }

    const previous = textOptions.previousAnswer?.trim() ? textOptions.previousAnswer : undefined;
    // Enter con algo escrito lo deja; vacio, el prompt real devuelve el valor por defecto.
    const typed = (value: string) =>
      value === '' && textOptions.defaultValue !== undefined ? textOptions.defaultValue : value;
    const candidates = [
      ...(previous !== undefined && g(fc.boolean) ? [previous] : []),
      ...Array.from({ length: 4 }, () => typed(g(() => row[1]))),
    ];
    const valid = candidates.find((value) => (textOptions.validate?.(value) ?? true) === true);

    // Si nada de lo que sabe escribir pasa, se rinde y vuelve: como una persona que no sabe que poner.
    return record(valid ?? BACK);
  }

  return {
    events,
    prompts: {
      askText: async () => '',
      askTextStep,
      chooseFromFilterList,
      chooseManyStep,
      chooseOrTypeStep,
      chooseOne: <T>(message: string, choices: ReadonlyArray<Choice<T> | Separator>) => chooseStep(message, choices),
      chooseStep,
      chooseStepWhileLoading: async <T, L>(
        _message: string,
        _choices: ReadonlyArray<Choice<T> | Separator>,
        _defaultValue: T | undefined,
        _pageSize: number,
        loading: Promise<L>,
      ) => ({ loaded: await loading }),
      confirm: async (message: string) => {
        count(message);

        return false;
      },
      editRowsStep,
      eraseLastAnswer: () => undefined,
      fitPageSize: () => 12,
      isPromptCancellation: () => false,
    },
  };
}

/** La pregunta del monto, con o sin la moneda ("Monto total en USD:"). */
const AMOUNT_QUESTION = /^(Monto total|Monto de la nota)/;

/**
 * Las preguntas a las que vuelve `finalize` desde mas adelante: el monto, si los opcionales cambian la moneda, la
 * fecha de pago de la E, si la fecha del comprobante que queda la deja antes (TUI-22), y el periodo de una nota, si
 * termina despues de la fecha de la nota (con `hoy`, `ayer` y `-N` en las fechas, TUI-18, el azar llega mas seguido).
 */
const FINALIZE_TARGET = /^(Monto total|Monto de la nota|Fecha de pago|Período desde|Período hasta)/;
const amountKey = (message: string): string => message.replace(/ en [A-Z]{3}:$/, ':');

/** Las preguntas del paso de los items de la E (NAV-10): un solo paso del asistente con su propia navegacion. */
const ITEMS_STEP =
  /^(Descripción del ítem \d+|Cantidad:|Unidad:|Importe( en [A-Z]{3})?:|Precio unitario|Importe total de |Ítems de )/;

/**
 * Cada pasada seguida por el paso de los items queda como una sola pregunta: Volver adentro del paso es navegacion
 * propia (de un item al anterior, del total al editor). Si la pasada termina con Esc, se salio del paso hacia atras.
 */
function collapseItemsStep(events: readonly PromptEvent[]): PromptEvent[] {
  const collapsed: PromptEvent[] = [];
  let run: PromptEvent[] = [];
  const flush = () => {
    const last = run.at(-1);

    if (last) {
      collapsed.push({ answer: last.answer === BACK ? BACK : 'ítems', kind: 'text', message: 'ítems' });
    }

    run = [];
  };

  for (const event of events) {
    if (ITEMS_STEP.test(event.message)) {
      run.push(event);
      continue;
    }

    flush();
    collapsed.push(event);
  }

  flush();

  return collapsed;
}

/** La pregunta de la emision: con "No, editar datos" empieza un paso de edicion (TUI-29). */
const EMISSION = /^¿Emitimos/;

/** Dos preguntas son la misma si tienen el mismo texto (el monto, sin la moneda). */
/**
 * Preguntas de la E cuyo texto cambia con el destino: el CUIT del pais nombra el pais, y el ID impositivo dice si es
 * obligatorio. Son la misma pregunta: al editar el destino, la nueva reemplaza a la vieja en el camino (si no se vuelve
 * a preguntar, la vieja sigue valiendo).
 */
const DESTINATION_QUESTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^ARCA no tiene un CUIT publicado para /, 'cuit-pais'],
  [/^ID impositivo del cliente en su país/, 'id-impositivo'],
];

const questionKey = (message: string): string =>
  DESTINATION_QUESTIONS.find(([question]) => question.test(message))?.[1] ?? amountKey(message);

const sameQuestion = (a: PromptEvent, b: PromptEvent): boolean => questionKey(a.message) === questionKey(b.message);

/**
 * Un paso de edicion en curso (TUI-29): lo de antes de editar (`before`, para Esc en la primera pregunta editada, que
 * reabre la lista) y lo preguntado en este paso (`asked`).
 */
interface EditPass {
  readonly asked: Set<PromptEvent>;
  readonly before: readonly PromptEvent[];
}

/**
 * Si `event` es `finalize` que vuelve al monto (o a la fecha de pago) desde el final del paso de edicion: la pregunta
 * ya se hizo en este paso, o ya se preguntaron cosas que van despues. Ahi el paso de edicion termino y el asistente
 * sigue como siempre, preguntando todo lo que viene despues.
 */
function returnsFromFinalize(path: readonly PromptEvent[], pass: EditPass, event: PromptEvent): boolean {
  const earlier = path.findLastIndex((item) => sameQuestion(item, event));

  return (
    FINALIZE_TARGET.test(event.message) &&
    earlier >= 0 &&
    (pass.asked.has(path[earlier] as PromptEvent) || path.some((item, at) => at > earlier && pass.asked.has(item)))
  );
}

/**
 * Preguntas con el mismo texto en dos pasos del mismo flujo: en "Repetir", "Otro período" y el opcional "Período del
 * servicio". Editando, no se sabe cual de las dos se pregunto ni cual queda (el opcional va despues y gana).
 */
const SHARED_QUESTIONS = /^Servicio (desde|hasta)/;

/** Una pregunta del camino cuya respuesta ya no se sabe si vale: `assertTypedValuesReachInput` no la mira. */
const unknownAnswer = (event: PromptEvent): PromptEvent => ({ answer: BACK, kind: 'text', message: event.message });

/**
 * Una respuesta del paso de edicion (TUI-29). El flujo se recorre de nuevo en orden y lo no marcado pasa sin preguntar,
 * asi que la respuesta reemplaza en su lugar a la primera de la misma pregunta despues de la ultima de este paso (o a
 * la de este paso, si se volvio a ella con Esc), y una pregunta nueva (por ejemplo, el documento del consumidor final
 * si el monto nuevo cruza el tope) va despues de la ultima de este paso. Si una lista cambio de respuesta, o se vuelve
 * a la seleccion de opcionales, lo que venia despues pudo dejar de aplicar: queda como respuesta desconocida hasta que
 * se vuelva a preguntar (lo que siga valiendo ya no se mira: nunca se mira de mas). Lo mismo al volver con Esc a una
 * pregunta de este paso.
 */
function answerWhileEditing(path: PromptEvent[], pass: EditPass, event: PromptEvent, group: RegExp): void {
  if (SHARED_QUESTIONS.test(event.message)) {
    path.forEach((item, at) => {
      if (sameQuestion(item, event)) {
        path[at] = unknownAnswer(item);
      }
    });
  }

  const current = path.findLastIndex((item) => pass.asked.has(item));
  const again = path.findIndex((item) => pass.asked.has(item) && sameQuestion(item, event));
  const target = again >= 0 ? again : path.findIndex((item, at) => at > current && sameQuestion(item, event));
  const at = target >= 0 ? target : current + 1;
  const changed =
    event.kind !== 'text' &&
    (group.test(event.message) || target < 0 || !isDeepStrictEqual(path[target]?.answer, event.answer));
  const answered = SHARED_QUESTIONS.test(event.message) ? unknownAnswer(event) : event;

  if (target >= 0) {
    path[at] = answered;
  } else {
    path.splice(at, 0, answered);
  }

  pass.asked.add(answered);

  // Tambien si se volvio con Esc a una pregunta de este paso: lo que se respondio despues se vuelve a preguntar si sigue
  // aplicando, y si no, ya no vale.
  if (changed || again >= 0) {
    path.forEach((item, index) => {
      if (index > at) {
        path[index] = unknownAnswer(item);
      }
    });
  }
}

/**
 * Las preguntas del camino que termino valiendo: Esc en una pregunta deshace la anterior (que se vuelve a preguntar), y
 * una pregunta que se repite seguida sin Esc (un reintento, como "Número" si ARCA no lo tiene) reemplaza a la anterior.
 * Un grupo de preguntas que es un solo paso del asistente (los opcionales) se rehace entero: si su primera pregunta
 * (`group`) vuelve a aparecer, lo respondido desde la vez anterior no cuenta. Lo que queda es lo que la persona
 * respondio en el camino final. El monto es una pregunta a la que el asistente vuelve desde mas adelante (si los
 * opcionales cambiaron la moneda, `finalize` vuelve a el, REV-74 #12), y su texto cambia con la moneda: si vuelve a
 * aparecer, la respuesta nueva reemplaza a la vieja y lo de despues sigue valiendo, porque pasa sin preguntar (TUI-50);
 * lo que se vuelve a preguntar en ese pase va en su lugar, como al editar. "No, editar datos" (TUI-29) abre un paso de
 * edicion: ver `answerWhileEditing`; Esc adentro no deshace nada (vuelve a la pregunta editada anterior, que se vuelve
 * a preguntar), y si la lista se vuelve a abrir (Esc en la primera pregunta editada), lo del paso se descarta entero.
 */
export function finalPath(events: readonly PromptEvent[], group: RegExp): PromptEvent[] {
  let path: PromptEvent[] = [];
  let editing: EditPass | undefined;
  /** Despues de que `finalize` volvio a una pregunta: lo que sigue pasa sin preguntar (TUI-50), como al editar. */
  let retry: EditPass | undefined;

  for (const event of collapseItemsStep(events)) {
    if (EDIT_LIST.test(event.message)) {
      // Se reabrio la lista: el paso de edicion se descarto con Esc y todo quedo como antes.
      if (editing) {
        path = [...editing.before];
      }

      editing =
        Array.isArray(event.answer) && event.answer.length > 0 ? { asked: new Set(), before: [...path] } : undefined;
      continue;
    }

    if (EMISSION.test(event.message)) {
      // El paso de edicion termino: se volvio a "¿Emitimos?". Lo mismo el pase despues de `finalize`.
      editing = undefined;
      retry = undefined;

      if (event.answer === EDIT_DATA) {
        continue;
      }
    }

    const fromEditing = editing !== undefined && returnsFromFinalize(path, editing, event);

    if (fromEditing) {
      editing = undefined;
    }

    if (editing) {
      if (event.answer !== BACK) {
        answerWhileEditing(path, editing, event, group);
      }

      continue;
    }

    // Volvio al monto (o a la fecha de pago, o al periodo) desde mas adelante por `finalize`: la respuesta nueva
    // reemplaza a la vieja y lo de despues sigue valiendo, porque pasa sin preguntar (TUI-50). Esc ahi vuelve a la
    // pregunta anterior, y lo de despues no cuenta hasta que se vuelva a preguntar.
    const earlier = FINALIZE_TARGET.test(event.message)
      ? path.findLastIndex((item) => amountKey(item.message) === amountKey(event.message))
      : -1;
    const retryAt = retry ? path.findLastIndex((item) => retry?.asked.has(item)) : -1;

    if (earlier >= 0 && (fromEditing || !retry || earlier <= retryAt)) {
      if (event.answer === BACK) {
        path.length = earlier;
        path.pop();
        retry = undefined;
      } else {
        path[earlier] = event;
        retry = { asked: new Set([event]), before: [] };
      }

      continue;
    }

    // En el pase, una pregunta que vuelve a correr (la olvido un `dependsOn` o se salteaba) va en su lugar, como al
    // editar; con Esc se vuelve a navegar como siempre desde ahi.
    if (retry) {
      if (event.answer !== BACK) {
        answerWhileEditing(path, retry, event, group);
        continue;
      }

      const current = path.findLastIndex((item) => retry?.asked.has(item));
      const target = path.findIndex((item, at) => at > current && sameQuestion(item, event));

      path.length = target >= 0 ? target : current + 1;
      retry = undefined;
    }

    if (event.answer === BACK) {
      path.pop();
      continue;
    }

    if (
      AMOUNT_QUESTION.test(event.message) &&
      path.length > 0 &&
      amountKey(path.at(-1)?.message ?? '') === amountKey(event.message)
    ) {
      path.pop();
    }

    const groupStart = group.test(event.message) ? path.findLastIndex((item) => item.message === event.message) : -1;

    if (groupStart >= 0) {
      path.length = groupStart;
    } else if (path.at(-1)?.message === event.message) {
      path.pop();
    }

    path.push(event);
  }

  return path;
}

/** Las preguntas y respuestas en texto, para el mensaje de un contraejemplo. */
export function describeEvents(events: readonly PromptEvent[]): string {
  return events
    .map((event) => {
      if (event.answer === BACK) {
        return `${event.message} → Esc`;
      }

      if (event.kind === 'text') {
        return `${event.message} → ${JSON.stringify(event.answer)}`;
      }

      if (event.kind === 'rows') {
        return `${event.message} → ${JSON.stringify(event.answer)}`;
      }

      const names = (Array.isArray(event.answer) ? event.answer : [event.answer]).map(
        (value) => event.choices.find((choice) => choice.value === value)?.name ?? String(value),
      );

      return `${event.message} → ${names.map(plain).join(', ') || '(nada)'}`;
    })
    .join('\n');
}
