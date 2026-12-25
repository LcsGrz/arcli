import type { FieldDef } from './required-field';
import type { WizardAnswers, WizardStep } from './wizard';

/*
 * Lo puro del grupo de opcionales (`optional-group.ts`): el catalogo, su memo y como se compone el valor con lo marcado
 * y lo respondido, sin preguntar nada. Lo usan `optionalGroup` y `requiredOptional`.
 */

/**
 * Un opcional del grupo: un dato (`FieldDef`) con lo que hace falta para mostrarlo en la seleccion y componerlo. Si
 * `required` da un motivo, el grupo no lo ofrece: lo pide `requiredOptional` como paso propio.
 */
export interface OptionalDef<K extends string, O, C> extends FieldDef<O, C> {
  readonly key: K;
  readonly label: string;
  /** Descripcion en la seleccion, de los valores aplicados. */
  readonly describe: (current: O, context: C) => string;
  /**
   * Campos de O que son de este opcional: solo esos se aplican, vuelven a `initial` al desmarcarlo y se limpian si deja
   * de estar disponible.
   */
  readonly owns: ReadonlyArray<keyof O & string>;
  /** Valor de `owns` cuando no esta disponible. Por defecto, el de `initial`. */
  readonly cleared?: (initial: O) => Partial<O>;
  /**
   * De que parte del contexto sale su valor inicial (por ejemplo, la alicuota copiada de la factura que se repite), como
   * una clave. Si al volver a correr el grupo la clave cambio, este opcional, y solo este, olvida su marca y sus
   * respuestas y vuelve a arrancar como la primera vez (con `preselected`).
   */
  readonly resetWhen?: (context: C) => string;
  /**
   * La respuesta ya no vale con lo que se eligió después en el flujo (por ejemplo, varias alícuotas con ítems): no se
   * aplica, sin olvidarla, así vuelve a valer si se cambia de nuevo.
   */
  readonly stale?: (answered: O, context: C) => boolean;
}

/**
 * Memo del grupo, que comparte con `requiredOptional`: las respuestas internas (REV-68) y el memo de cada pregunta
 * interna (por ejemplo, los items de la E a medio cargar).
 */
export interface OptionalGroupMemo<K, O> {
  readonly answers: WizardAnswers<O>;
  /**
   * Lo marcado con que el grupo armo su ultimo resultado: `reapply` recompone con eso, no con lo que marco despues un
   * `requiredOptional` posterior (si no, el grupo se quedaria con su dato y el paso obligatorio se saltearia).
   */
  readonly applied?: readonly K[];
  /** Lo que cuenta para el resultado: lo elegido en la seleccion y lo respondido como obligatorio. */
  readonly marked: readonly K[];
  readonly memos: Map<string, unknown>;
  /** Lo elegido en la seleccion; `undefined` mientras no se confirmo ninguna (arranca con `preselected`). */
  readonly picked?: readonly K[];
  /** La clave de `resetWhen` de cada opcional que la declara, la ultima vez que corrio el grupo. */
  readonly resetKeys?: ReadonlyMap<K, string>;
}

export function emptyMemo<K, O>(): OptionalGroupMemo<K, O> {
  return { answers: new Map(), marked: [], memos: new Map() };
}

/**
 * El memo con lo que cambio de contexto olvidado: cada opcional cuya clave de `resetWhen` no es la recordada pierde su
 * marca, sus respuestas y los memos de sus preguntas, y si esta en `preselected` vuelve a arrancar marcado. Guarda las
 * claves actuales. Los demas opcionales quedan como estaban. No toca `remembered`: devuelve un memo nuevo (con sus
 * propios mapas), asi `skip` lo puede mirar sin olvidar nada.
 */
export function forgetChanged<K extends string, O, C>(
  options: ReadonlyArray<OptionalDef<K, O, C>>,
  remembered: OptionalGroupMemo<K, O>,
  context: C,
  preselected: readonly K[],
): OptionalGroupMemo<K, O> {
  const resetKeys = new Map<K, string>();

  for (const option of options) {
    if (option.resetWhen) {
      resetKeys.set(option.key, option.resetWhen(context));
    }
  }

  const changed = options.filter((option) => {
    const before = remembered.resetKeys?.get(option.key);

    return before !== undefined && before !== resetKeys.get(option.key);
  });
  const reset = new Set(changed.map((option) => option.key));
  const answers = new Map(remembered.answers);
  const memos = new Map(remembered.memos);

  for (const option of changed) {
    for (const step of option.steps(context)) {
      answers.delete(step.name);
      memos.delete(step.name);
    }
  }

  const kept = (keys: readonly K[]) => keys.filter((key) => !reset.has(key));

  return {
    answers,
    applied: remembered.applied && kept(remembered.applied),
    marked: [...kept(remembered.marked), ...preselected.filter((key) => reset.has(key))],
    memos,
    picked: remembered.picked && kept(remembered.picked),
    resetKeys,
  };
}

export function pickOwned<O>(value: O, owns: ReadonlyArray<keyof O & string>): Partial<O> {
  return Object.fromEntries(owns.map((key) => [key, value[key]])) as Partial<O>;
}

export function isRequired<K extends string, O, C>(option: OptionalDef<K, O, C>, context: C): boolean {
  return option.required?.(context) !== undefined;
}

/** Las claves de `keys` que estan en `options` y disponibles, sin repetir y en el orden del catalogo. */
export function keepAvailable<K extends string, O, C>(
  options: ReadonlyArray<OptionalDef<K, O, C>>,
  keys: readonly K[],
  context: C,
): K[] {
  return options.filter((option) => keys.includes(option.key) && option.available(context)).map((option) => option.key);
}

/**
 * Las preguntas de los opcionales se corren juntas en un asistente anidado: un nombre repetido mezclaria respuestas, y
 * una pregunta que depende de otro opcional se rompe si ese no esta marcado. Como las preguntas salen del contexto, se
 * controla con el contexto de cada corrida y con todos los opcionales (no solo lo marcado), asi falla siempre igual.
 */
export function assertCatalog<K extends string, O, C>(
  group: string,
  options: ReadonlyArray<OptionalDef<K, O, C>>,
  context: C,
): void {
  const owner = new Map<string, K>();
  const stepsOf = options.map((option) => ({ option, steps: option.steps(context) }));

  for (const { option, steps } of stepsOf) {
    for (const step of steps) {
      const other = owner.get(step.name);

      if (other !== undefined) {
        throw new Error(
          `En el grupo ${group}, la pregunta ${step.name} esta en los opcionales ${other} y ${option.key}.`,
        );
      }

      owner.set(step.name, option.key);
    }
  }

  for (const { option, steps } of stepsOf) {
    for (const step of steps) {
      for (const dependency of step.dependsOn ?? []) {
        const name = typeof dependency === 'string' ? dependency : dependency.step;
        const other = owner.get(name);

        if (other !== undefined && other !== option.key) {
          throw new Error(
            `En el grupo ${group}, la pregunta ${step.name} del opcional ${option.key} depende de ${name}, del opcional ${other}.`,
          );
        }
      }
    }
  }
}

/**
 * Las respuestas de `steps` sobre `from`, como si se confirmara cada pregunta con lo que ofrece. `undefined` si alguna
 * que aplica no tiene respuesta: el opcional esta a medias.
 */
export function replay<O>(steps: ReadonlyArray<WizardStep<O>>, from: O, answers: WizardAnswers<O>): O | undefined {
  let answered = from;

  for (const step of steps) {
    if (step.skip?.(answered)) {
      continue;
    }

    const answer = answers.get(step.name);

    if (!answer) {
      return undefined;
    }

    answered = { ...answered, ...answer };
  }

  return answered;
}

/**
 * Lo que vale el grupo con lo marcado y lo respondido: `initial`, con los `owns` de cada opcional marcado, disponible y
 * completo (todas sus preguntas que aplican respondidas), en el orden del catalogo, y los `owns` de cada opcional no
 * disponible en `cleared`. Lo desmarcado o a medias queda como en `initial`.
 */
export function composeOptionals<K extends string, O, C>(
  initial: O,
  marked: readonly K[],
  options: ReadonlyArray<OptionalDef<K, O, C>>,
  context: C,
  answers: WizardAnswers<O>,
): O {
  return composeGroup(initial, marked, options, context, answers).value;
}

/** `composeOptionals`, con los opcionales que entraron en el valor (marcados, disponibles y completos). */
export function composeGroup<K extends string, O, C>(
  ...[initial, marked, options, context, answers]: Parameters<typeof composeOptionals<K, O, C>>
): { readonly applied: K[]; readonly value: O } {
  const markedKeys = new Set(marked);
  const applied: K[] = [];
  let composed = initial;

  for (const option of options) {
    if (!markedKeys.has(option.key) || !option.available(context)) {
      continue;
    }

    const answered = replay(option.steps(context), composed, answers);

    if (answered && !option.stale?.(answered, context)) {
      applied.push(option.key);
      composed = { ...composed, ...pickOwned(answered, option.owns) };
    }
  }

  for (const option of options) {
    if (!option.available(context)) {
      composed = { ...composed, ...(option.cleared?.(initial) ?? pickOwned(initial, option.owns)) };
    }
  }

  return { applied, value: composed };
}
