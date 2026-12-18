import { isDeepStrictEqual } from 'node:util';

/** Respuesta de un paso para volver al anterior. */
export const BACK = Symbol('volver');

export type Back = typeof BACK;

/**
 * La respuesta de un paso que corrio sin preguntar (consulto algo y resulto que no hacia falta): no escribe nada ni
 * entra en la historia, asi "Volver" y la vista previa rechazada llegan a una pregunta de verdad, sin consultar de nuevo
 * por el camino. Se compara por identidad. Entre las respuestas queda solo como marca de que corrio, para que `resume`
 * lo pase de largo (el paso de edicion lo vuelve a correr, TUI-29): no es una respuesta anterior ni hace olvidar a los
 * que dependen del paso.
 */
export const NOT_ASKED: Readonly<Record<string, never>> = Object.freeze({});

/** Un dato que completa un paso anterior: si falta, el flujo esta mal armado, no es un error de quien lo usa. */
export function requireStepValue<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new Error(`Falta ${name}: lo completa un paso anterior del asistente.`);
  }

  return value;
}

/**
 * Un paso anterior del que depende otro: por nombre (cualquier cambio en su respuesta cuenta) o solo por algunos campos
 * de su respuesta, con `.` para los anidados (`options.voucherDate`): si cambian otros, no cuenta.
 */
export type WizardDependency = string | { readonly fields: readonly string[]; readonly step: string };

/**
 * Lo que un paso recuerda ademas de su respuesta: por ejemplo, lo marcado y las respuestas internas de un grupo de
 * opcionales. Se olvida junto con la respuesta cuando un `dependsOn` la invalida, y no cuenta para `dependsOn`: los que
 * dependen del paso solo ven su respuesta. Se reemplaza con `set` y no se muta en el lugar: el descarte del paso de
 * edicion (TUI-29) copia `memos` de forma superficial.
 */
export interface StepMemo {
  get<T>(): T | undefined;
  set<T>(value: T): void;
}

export interface WizardStep<S> {
  /** Unico entre los pasos del asistente: con el se recuerda la ultima respuesta del paso. */
  readonly name: string;
  /**
   * Pasos anteriores de los que lee algo para preguntar: el texto, las opciones, la opcion por defecto o la validacion
   * (por ejemplo, el numero de documento depende del tipo). Si la respuesta de uno de ellos cambia (o, con `fields`, uno
   * de esos campos), este paso olvida la suya, y tambien los que dependen de este. Solo tiene efecto en un paso que usa
   * `previous`, o del que depende otro que lo usa.
   */
  readonly dependsOn?: readonly WizardDependency[];
  /**
   * Pasos que no aplican al estado actual (por ejemplo, el DNI si el receptor es consumidor final). Recibe el memo del
   * paso (sin memo, fuera del motor, cuenta como vacio): no tiene que depender de lo que el mismo paso guarda al
   * responder, o "Volver" desde el siguiente lo saltearia.
   */
  readonly skip?: (state: S, memo?: StepMemo) => boolean;
  /**
   * Un paso con `edit` que no se pregunta solo, pero se puede pedir desde "¿Qué datos cambiamos?" (TUI-29): mientras
   * devuelve `true` y el paso no tiene respuesta, pasa como salteado, pero su fila sale en la lista (con `describe` del
   * estado final) y, marcada, se pregunta. Una vez respondido es un paso como los demás. Por ejemplo, la cuenta
   * bancaria de una FCE con una sola cuenta guardada. `skip` gana: un paso salteado no se ofrece.
   */
  readonly onlyWhenEdited?: (state: S) => boolean;
  /**
   * Lo que muestra un paso salteado al pasar hacia adelante, en el lugar de la pregunta: por ejemplo, la cotizacion que
   * exige ARCA y que por eso no se pregunta. No escribe nada ni entra en la historia: "Volver" lo pasa de largo. Con
   * `resume` no se llama. Al editar datos (TUI-29) se llama con `before`, el estado que llego a "¿Emitimos?" antes de
   * este paso de edicion: el paso decide si su aviso cambio (por ejemplo, otra moneda) y solo entonces lo muestra.
   * Despues de volver al dueño por `finalize` (TUI-50), los pasos que siguen al dueño lo reciben con el estado que no
   * paso `finalize`. En el resto, `before` no va.
   */
  readonly skipNotice?: (state: S, context: { readonly before?: S }) => Promise<void>;
  /**
   * Un paso que no pregunta en el estado actual pero igual escribe: si devuelve campos, se aplican como su respuesta,
   * sin entrar en la historia ("Volver" lo pasa de largo, no queda atrapado en el). Se mira despues de `skip`.
   */
  readonly auto?: (state: S, memo: StepMemo) => Partial<S> | undefined;
  /**
   * Usa el memo de otro paso del asistente en vez del propio: por ejemplo, el dato obligatorio de un grupo de
   * opcionales guarda lo respondido en el memo del grupo. Ese memo se olvida solo cuando se olvida el del otro paso.
   */
  readonly memoOf?: string;
  /**
   * Campos que escribe el paso: `finalize` vuelve al ultimo paso respondido que escribe el campo que fallo. Con una
   * funcion, segun lo que respondio (el estado de antes del paso y su memo): un grupo de opcionales escribe solo los
   * campos de lo marcado.
   */
  readonly writes?: readonly string[] | ((state: S, memo: StepMemo) => readonly string[]);
  /**
   * Un dato que se puede cambiar desde "¿Emitimos?" ("No, editar datos", TUI-29). Los pasos con el mismo `id` son un
   * solo dato y se editan juntos (la moneda y el monto); la etiqueta y `describe` (el valor actual, con el estado final)
   * salen del primero que se respondio.
   */
  readonly edit?: {
    /** El valor actual, con el estado final y el memo del paso (con `memoOf`, el del otro paso). */
    readonly describe: (state: S, memo: StepMemo) => string;
    readonly id: string;
    readonly label: string;
  };
  /**
   * Cuando el motor da por respondido el paso con su respuesta guardada, sin preguntar (el paso de edicion de
   * "¿Emitimos?", `resume` y lo que sigue al dueño despues de `finalize`), escribe lo que devuelve en vez de
   * `previous`: recompone la respuesta sobre el estado actual. Sirve para un paso que escribe un objeto entero (el
   * `advanced` del grupo de opcionales) que un paso anterior pudo cambiar en esta pasada: sin `reapply`, lo pisaria con
   * su copia vieja. Lo que devuelve queda como su respuesta (la proxima edicion parte de eso). Lo reaplicado nunca hace
   * olvidar a los que dependen del paso: por eso no se declara `dependsOn` sobre campos que el `reapply` de otro paso
   * pueda cambiar (por ejemplo, los `cleared` del grupo). Contrato: con el mismo estado con el que se respondio, da lo
   * mismo que `previous`. A diferencia de `dependsOn`, que olvida la respuesta y vuelve a preguntar, `reapply` la
   * conserva.
   */
  readonly reapply?: (state: S, previous: Partial<S>, memo: StepMemo) => Partial<S>;
  /** Devuelve los campos que completa, BACK para volver al paso anterior o `NOT_ASKED` si no pregunto nada. */
  readonly run: (state: S, options: StepRunOptions<S>) => Promise<Back | Partial<S>>;
}

/** Lo que recibe un paso al preguntar, ademas del estado. */
interface StepRunOptions<S> {
  /**
   * Lo que devolvio la ultima vez que se respondio, si sigue valiendo: al volver a la pregunta, arranca marcado o
   * escrito.
   */
  readonly previous?: Partial<S> | undefined;
  /** Lo que el paso recuerda ademas de su respuesta. */
  readonly memo: StepMemo;
  /**
   * El mensaje de `finalize` si se volvio a este paso porque su respuesta no paso el control final: la pregunta lo
   * muestra antes de preguntar de nuevo.
   */
  readonly error?: string | undefined;
  /**
   * Los campos de ese control, para un paso que pregunta varios (un grupo de opcionales vuelve a la pregunta que escribe
   * el campo).
   */
  readonly failedFields?: readonly string[] | undefined;
  /**
   * El estado con todas las respuestas que no paso `finalize`, si se volvio a este paso por su error (no con `resume`):
   * lo que sigue pasa sin preguntar con lo que tenia (TUI-50), asi que la pregunta puede validar contra eso (por
   * ejemplo, la fecha del comprobante elegida en los opcionales, que van despues).
   */
  readonly failedState?: S | undefined;
}

/**
 * Control final, con todas las respuestas: si falla, el asistente vuelve al ultimo paso que escribe `field` (`writes`),
 * con `message`, en vez de terminar. Con varios campos, al dueño del primero que tenga uno respondido. Si ningun paso
 * respondido los escribe, o si el dueño insiste con la misma respuesta, termina igual (el error queda para la vista
 * previa). Con `blocking` (una regla de la entrada, que la vista previa rechaza por lo mismo) no se insiste: vuelve al
 * dueño cada vez, con el error, en vez de mostrar el error de la vista previa con los flags. Despues del dueño, lo que sigue pasa sin preguntar con su respuesta (o `reapply`), como al editar (TUI-50):
 * se pregunta lo que olvido un `dependsOn` del dueño, lo que no tiene respuesta y lo que habia dado `NOT_ASKED`. Con Esc
 * se vuelve a navegar como siempre.
 */
export type WizardFinalize<S> = (
  state: S,
) => { readonly blocking?: boolean; readonly field: string | readonly string[]; readonly message: string } | undefined;

/** Un error de `finalize` de un asistente de afuera, para retomar este en la pregunta que escribe el campo. */
interface WizardResume {
  readonly fields: readonly string[];
  readonly message: string;
}

export interface WizardOptions<S> {
  /** Lo que recuerda cada paso ademas de su respuesta, por nombre. Como `answers`, se puede compartir entre corridas. */
  readonly memos?: Map<string, unknown>;
  readonly finalize?: WizardFinalize<S>;
  /**
   * Arranca en el ultimo paso respondido que escribe uno de `fields` (en orden), con el error: los anteriores se dan por
   * respondidos con lo que tenian (con "Volver" se pueden cambiar). Si ninguno lo escribe, arranca desde el primero.
   */
  readonly resume?: WizardResume;
  /**
   * Corre al final, despues de `finalize`, con el estado completo: la vista previa y "¿Emitimos?". Si devuelve BACK
   * (Esc), el asistente vuelve a la ultima pregunta respondida, con todo lo respondido, en vez de terminar (TUI-15).
   * Con `{ edit }`, pregunta solo esos datos (TUI-29) y vuelve a llamarlo con la entrada nueva.
   */
  readonly confirm?: (state: S, context: WizardConfirmContext) => Promise<WizardConfirmResult>;
}

/**
 * Un dato de "¿Qué datos cambiamos?": un `id` de `edit`, con su etiqueta y su valor actual. Lo muestra el cierre del
 * asistente (`emission-closing.ts`, TUI-29).
 */
export interface WizardEditable {
  readonly id: string;
  readonly label: string;
  readonly value: string;
}

/** Lo que recibe `confirm` ademas del estado. */
export interface WizardConfirmContext {
  /** En el orden de los pasos, uno por `id`: los pasos respondidos con `edit` (sin los salteados, `auto` ni `NOT_ASKED`). */
  readonly editable: readonly WizardEditable[];
  /**
   * Si se volvio con Esc desde la primera pregunta editada: reabrir la lista con esto marcado. El estado es el mismo
   * objeto que antes de editar, asi el cierre reconoce su vista previa por identidad y no consulta ARCA de nuevo.
   */
  readonly reopen?: { readonly marked: readonly string[] };
}

/** BACK vuelve a la ultima pregunta, nada termina y `{ edit }` pregunta esos `id` de `edit` (TUI-29). */
export type WizardConfirmResult = Back | void | { readonly edit: readonly string[] };

/** La ultima respuesta de cada paso, por nombre. Un asistente que se vuelve a correr la puede compartir. */
export type WizardAnswers<S> = Map<string, Partial<S>>;

const dependencyStep = (dependency: WizardDependency): string =>
  typeof dependency === 'string' ? dependency : dependency.step;

function fieldAt(answer: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (value, key) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined),
      answer,
    );
}

/** Si el cambio de respuesta de `changed` (de `before` a `after`) afecta a quien declara `dependency`. */
function isAffected(dependency: WizardDependency, changed: string, before: unknown, after: unknown): boolean {
  if (typeof dependency === 'string') {
    return dependency === changed;
  }

  return (
    dependency.step === changed &&
    dependency.fields.some((field) => !isDeepStrictEqual(fieldAt(before, field), fieldAt(after, field)))
  );
}

/**
 * Los pasos que dependen del cambio de respuesta de `name`, directa o indirectamente: olvidan la suya. Un paso que
 * olvida su respuesta cuenta como cambiada entera para los que dependen de el. La usa tambien quien corre preguntas
 * de a una fuera de `runWizard` (`requiredOptional`).
 */
export function dependentsOf<S>(
  steps: ReadonlyArray<WizardStep<S>>,
  name: string,
  before: unknown,
  after: unknown,
): Set<string> {
  const dependents = new Set<string>();
  const direct = steps.filter((step) =>
    step.dependsOn?.some((dependency) => isAffected(dependency, name, before, after)),
  );
  const pending = direct.map((step) => step.name);

  pending.forEach((dependent) => dependents.add(dependent));

  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    for (const step of steps) {
      if (!dependents.has(step.name) && step.dependsOn?.some((dependency) => dependencyStep(dependency) === current)) {
        dependents.add(step.name);
        pending.push(step.name);
      }
    }
  }

  return dependents;
}

/**
 * Un `dependsOn` que no nombra un paso anterior no protege de nada, y un `memoOf` que no nombra un paso del asistente
 * no comparte nada: el flujo esta mal armado.
 */
function assertDependencies<S>(steps: ReadonlyArray<WizardStep<S>>): void {
  const names = new Set(steps.map((step) => step.name));

  steps.forEach((step, index) => {
    if (step.memoOf !== undefined && !names.has(step.memoOf)) {
      throw new Error(`El paso ${step.name} usa el memo de ${step.memoOf}, que no es un paso del asistente.`);
    }

    const earlier = new Set(steps.slice(0, index).map((other) => other.name));
    const unknown = step.dependsOn?.map(dependencyStep).filter((name) => !earlier.has(name)) ?? [];

    if (unknown.length > 0) {
      throw new Error(`El paso ${step.name} depende de ${unknown.join(', ')}, que no es un paso anterior.`);
    }
  });
}

function writesOf<S>(step: WizardStep<S> | undefined, state: S, memo: StepMemo): readonly string[] {
  const writes = step?.writes;

  return typeof writes === 'function' ? writes(state, memo) : (writes ?? []);
}

/**
 * Donde retoma `resume`: recorre los pasos con lo que tienen respondido (sin preguntar) y devuelve el ultimo que escribe
 * el primero de `fields` que tenga dueño, o -1. Se corta en el primer paso que aplica y no tiene respuesta.
 */
function findResumeIndex<S>(
  steps: ReadonlyArray<WizardStep<S>>,
  initial: S,
  answers: WizardAnswers<S>,
  memos: Map<string, unknown>,
  fields: readonly string[],
): number {
  const answered: Array<{ readonly index: number; readonly writes: readonly string[] }> = [];
  let state = initial;

  for (const [index, step] of steps.entries()) {
    const memo = stepMemo(memos, step.memoOf ?? step.name);

    if (step.skip?.(state, memo)) {
      continue;
    }

    const automatic = step.auto?.(state, memo);
    const answer = automatic ?? answers.get(step.name);

    // Sin respuesta se corta, salvo en un paso que solo se pregunta al editarlo: pasa como uno que no pregunto.
    if (!answer && !step.onlyWhenEdited?.(state)) {
      break;
    }

    if (!answer || answer === NOT_ASKED) {
      continue;
    }

    if (!automatic) {
      answered.push({ index, writes: writesOf(step, state, memo) });
    }

    state = { ...state, ...answer };
  }

  for (const field of fields) {
    const owner = answered.findLast((entry) => entry.writes.includes(field));

    if (owner) {
      return owner.index;
    }
  }

  return -1;
}

/**
 * Los datos editables de lo respondido: la historia solo tiene preguntas de verdad (ni salteados, ni `auto`, ni
 * `NOT_ASKED`) y va en el orden de los pasos, asi que el primero de cada `id` es el primer paso del grupo. Un paso que
 * solo se pregunta al editarlo (`onlyWhenEdited`) y no se respondio, tambien, en su lugar.
 */
function editableOf<S>(
  steps: ReadonlyArray<WizardStep<S>>,
  history: ReadonlyArray<{ readonly index: number }>,
  state: S,
  memos: Map<string, unknown>,
): WizardEditable[] {
  const editable: WizardEditable[] = [];
  const answered = new Set(history.map(({ index }) => index));

  steps.forEach((step, index) => {
    const { edit } = step;
    const memo = stepMemo(memos, step.memoOf ?? step.name);
    const offered =
      edit !== undefined &&
      (answered.has(index) || (step.onlyWhenEdited?.(state) === true && !step.skip?.(state, memo)));

    if (offered && !editable.some((entry) => entry.id === edit.id)) {
      editable.push({ id: edit.id, label: edit.label, value: edit.describe(state, memo) });
    }
  });

  return editable;
}

/**
 * Un paso de edicion en curso (TUI-29): recorre el flujo desde el principio como `resume`, pero para en lo marcado, en
 * lo que aplica sin respuesta y en lo que dio `NOT_ASKED` (vuelve a correr). Lo que valida contra otro paso tiene que
 * declarar `dependsOn`: si no, pasa con su respuesta vieja aunque el estado nuevo ya no la acepte (o recompuesta con
 * `reapply`, si lo declara). `before` es lo de antes de editar, para descartarlo todo con Esc en la primera pregunta.
 */
interface EditPass<S> {
  readonly marked: readonly string[];
  /** Los pasos preguntados en este paso de edicion: si se vuelve a uno, se vuelve a preguntar aunque tenga respuesta. */
  readonly asked: Set<number>;
  /** Las preguntas respondidas, para que Esc vuelva a la anterior y no a un paso que paso sin preguntar. */
  readonly stack: Array<{ readonly historyLength: number; readonly index: number; readonly state: S }>;
  readonly before: {
    readonly answers: ReadonlyArray<[string, Partial<S>]>;
    readonly history: ReadonlyArray<{ readonly index: number; readonly state: S }>;
    readonly insisted: readonly string[];
    readonly memos: ReadonlyArray<[string, unknown]>;
    readonly state: S;
  };
}

/** Vacia `map` y lo vuelve a llenar con `entries`: `answers` y `memos` pueden ser de afuera y se comparten por identidad. */
function refill<K, V>(map: Map<K, V>, entries: ReadonlyArray<[K, V]>): void {
  map.clear();
  entries.forEach(([key, value]) => map.set(key, value));
}

/** El memo de `name` guardado en `memos`. */
export function stepMemo(memos: Map<string, unknown>, name: string): StepMemo {
  return {
    get: <T>() => memos.get(name) as T | undefined,
    set: <T>(value: T) => {
      memos.set(name, value);
    },
  };
}

/**
 * Corre los pasos en orden y permite volver atras, una pregunta por paso. Al volver se restaura el estado que habia
 * antes del paso anterior, asi una respuesta vieja no queda colgada si cambia el camino, y cada paso recibe su ultima
 * respuesta para ofrecerla de nuevo (todos se vuelven a preguntar; lo recordado solo arranca marcado o escrito). Si una
 * respuesta cambia, se olvidan solo las de los pasos que dependen de ella (`dependsOn`, tambien de forma indirecta),
 * con su memo: el resto sigue ofreciendo la suya, que igual pasa por la validacion del paso. Al final corre `finalize`:
 * si falla, vuelve al paso que escribe el campo (una vez por respuesta, salvo `blocking`: si el paso la repite, termina),
 * y lo que sigue pasa sin preguntar si tiene respuesta (TUI-50). Con `resume` arranca en el paso que escribe el campo
 * de un error de afuera. Despues de `finalize` corre `confirm` (la vista
 * previa): si vuelve, retoma en la ultima pregunta respondida. Si pide editar datos, recorre el flujo de nuevo
 * preguntando solo eso y lo que quedo sin respuesta (`EditPass`), y vuelve a `confirm`. Devuelve el estado final, o
 * `undefined` si se vuelve desde el primer paso (salir del flujo).
 */
export async function runWizard<S>(
  steps: ReadonlyArray<WizardStep<S>>,
  initial: S,
  answers: WizardAnswers<S> = new Map(),
  options: WizardOptions<S> = {},
): Promise<S | undefined> {
  assertDependencies(steps);

  const memos = options.memos ?? new Map<string, unknown>();
  const history: Array<{ readonly index: number; readonly state: S }> = [];
  let state = initial;
  let index = 0;
  let failure:
    | {
        readonly answer: unknown;
        readonly fields: readonly string[];
        readonly index: number;
        readonly key: string;
        readonly message: string;
      }
    | undefined;
  /** El ultimo paso respondido que escribe el primero de `fields` que tenga dueño, o -1. */
  const ownerIndex = (entries: typeof history, fields: readonly string[]): number => {
    for (const field of fields) {
      const found = entries.findLastIndex((entry) => {
        const step = steps[entry.index];

        return writesOf(step, entry.state, stepMemo(memos, step?.memoOf ?? step?.name ?? '')).includes(field);
      });

      if (found >= 0) {
        return found;
      }
    }

    return -1;
  };
  /** El error de `finalize` con todas las respuestas, con sus campos y su clave (los campos juntos), o `undefined`. */
  const finalFailureOf = (
    current: S,
  ):
    | { readonly blocking: boolean; readonly fields: readonly string[]; readonly key: string; readonly message: string }
    | undefined => {
    const failed = options.finalize?.(current);

    if (!failed) {
      return undefined;
    }

    const fields = typeof failed.field === 'string' ? [failed.field] : failed.field;

    return { blocking: failed.blocking === true, fields, key: fields.join(','), message: failed.message };
  };
  /** Campos cuyo dueño volvio a dar la misma respuesta despues del error: `finalize` ya no vuelve por ellos. */
  const insisted = new Set<string>();
  /** Con `resume`, el paso donde arranca: los anteriores se dan por respondidos con lo que tenian. */
  let resumeAt = options.resume ? findResumeIndex(steps, initial, answers, memos, options.resume.fields) : -1;
  /** Con "No, editar datos" en "¿Emitimos?", el paso de edicion en curso (TUI-29). */
  let editing: EditPass<S> | undefined;
  /**
   * Despues de volver al dueño por `finalize` (TUI-50): los pasos que siguen a `from` pasan sin preguntar con su respuesta
   * (o `reapply`), como al editar, hasta el final o hasta una vuelta con Esc. `before` es el estado que no paso
   * `finalize`, para `skipNotice`.
   */
  let retryPass: { readonly before: S; readonly from: number } | undefined;
  /** Con Esc en la primera pregunta editada: lo marcado, para que `confirm` reabra la lista. */
  let reopen: WizardConfirmContext['reopen'];

  /** Aplica la respuesta de un paso: los que dependen de ella olvidan la suya si cambio. */
  const answer = (step: WizardStep<S>, previous: Partial<S> | undefined, result: Partial<S>): void => {
    // Tambien sin respuesta anterior: un paso que antes se salteaba puede tener dependientes con respuestas viejas.
    if (!isDeepStrictEqual(previous, result)) {
      for (const name of dependentsOf(steps, step.name, previous, result)) {
        answers.delete(name);
        memos.delete(name);
      }
    }

    answers.set(step.name, result);
    state = { ...state, ...result };
  };

  /**
   * Esc en la primera pregunta editada: todo queda como antes de editar, mutando los mismos `Map` (pueden ser de afuera)
   * y con el mismo objeto de estado, y se vuelve a `confirm` para reabrir la lista.
   */
  const discardEdit = (pass: EditPass<S>): void => {
    refill(answers, pass.before.answers);
    refill(memos, pass.before.memos);
    history.splice(0, history.length, ...pass.before.history);
    insisted.clear();
    pass.before.insisted.forEach((key) => insisted.add(key));
    state = pass.before.state;
    index = steps.length;
    reopen = { marked: pass.marked };
  };

  for (;;) {
    if (index >= steps.length) {
      // El paso de edicion termina al llegar al final: si `finalize` falla, vuelve al dueño del campo como siempre.
      editing = undefined;
      retryPass = undefined;

      // Al reabrir la lista, lo de antes de editar ya paso `finalize`: no se controla de nuevo.
      if (!reopen) {
        const failed = finalFailureOf(state);
        // Lo que la vista previa rechaza igual (`blocking`) vuelve al dueño aunque insista: si no, se veria el error de
        // la vista previa (el de los flags) y despues el del asistente.
        const owner =
          failed && (failed.blocking || !insisted.has(failed.key)) ? ownerIndex(history, failed.fields) : -1;

        if (failed && owner >= 0) {
          const failedState = state;

          ({ index, state } = history[owner] as (typeof history)[number]);
          retryPass = { before: failedState, from: index };
          history.length = owner;
          failure = { ...failed, answer: answers.get(steps[index]?.name ?? ''), index };
          continue;
        }
      }

      const context: WizardConfirmContext = {
        editable: editableOf(steps, history, state, memos),
        ...(reopen ? { reopen } : {}),
      };

      reopen = undefined;

      // La vista previa: con Esc en "¿Emitimos?", de vuelta a la ultima pregunta respondida (TUI-15).
      const confirmed = await options.confirm?.(state, context);

      // "No, editar datos": se recorre el flujo de nuevo desde el principio, preguntando solo lo marcado (TUI-29).
      if (typeof confirmed === 'object') {
        editing = {
          asked: new Set(),
          before: { answers: [...answers], history: [...history], insisted: [...insisted], memos: [...memos], state },
          marked: confirmed.edit,
          stack: [],
        };
        insisted.clear();
        history.length = 0;
        state = initial;
        index = 0;
        // El `resume` de afuera ya se uso: el paso de edicion para solo en lo marcado y en lo que no tiene respuesta.
        resumeAt = -1;
        continue;
      }

      if (confirmed !== BACK) {
        return state;
      }

      // Lo que el dueño insistio no paso `finalize` y la vista previa lo rechaza por lo mismo: se vuelve al dueño con
      // el error, como `finalize`, y no a la ultima pregunta, que puede ser otra (en un grupo de opcionales, su
      // seleccion). Si no, un Enter de mas en la ultima pregunta cae en otra que no tiene que ver con el error.
      const failed = finalFailureOf(state);
      const insistedFailure = failed && insisted.has(failed.key) ? failed : undefined;
      const owner = insistedFailure ? ownerIndex(history, insistedFailure.fields) : -1;

      // De vuelta desde la vista previa: si la misma respuesta vuelve a fallar, `finalize` vuelve a llevar al dueño.
      insisted.clear();

      if (insistedFailure && owner >= 0) {
        const failedState = state;

        ({ index, state } = history[owner] as (typeof history)[number]);
        retryPass = { before: failedState, from: index };
        history.length = owner;
        failure = { ...insistedFailure, answer: answers.get(steps[index]?.name ?? ''), index };
        continue;
      }

      const last = history.pop();

      if (!last) {
        return undefined;
      }

      ({ index, state } = last);
      continue;
    }

    const step = steps[index];

    if (!step) {
      index += 1;
      continue;
    }

    const memo = stepMemo(memos, step.memoOf ?? step.name);

    if (step.skip?.(state, memo)) {
      // Al pasar hacia adelante y al editar (con el estado de antes, para que el paso compare), no al retomar con
      // `resume`, que recorre sin mostrar nada.
      if (!(resumeAt > index)) {
        // Despues de volver al dueño por `finalize`, con el estado que no paso `finalize` (TUI-50).
        const retried = retryPass && index > retryPass.from ? { before: retryPass.before } : {};

        await step.skipNotice?.(state, editing ? { before: editing.before.state } : retried);
      }

      index += 1;
      continue;
    }

    const automatic = step.auto?.(state, memo);

    if (automatic) {
      answer(step, answers.get(step.name), automatic);
      index += 1;
      continue;
    }

    const stored = answers.get(step.name);
    // Al editar, lo que no se pregunto todavia en este paso de edicion, y si esta marcado.
    const pending = editing !== undefined && !editing.asked.has(index);
    const marked = pending && step.edit !== undefined && editing?.marked.includes(step.edit.id) === true;

    // Sin respuesta, un paso que solo se pregunta al editarlo pasa como salteado, salvo que se haya marcado.
    if ((stored ?? NOT_ASKED) === NOT_ASKED && !marked && step.onlyWhenEdited?.(state)) {
      index += 1;
      continue;
    }

    // Al editar, pasa sin preguntar lo que no esta marcado ni se pregunto ya en este paso de edicion; lo que no tiene
    // respuesta (la olvido un `dependsOn` o antes se salteaba) se pregunta igual, como en `resume`. Despues de volver al
    // dueño por `finalize`, lo que sigue al dueño pasa igual (TUI-50).
    const passes = resumeAt > index || (retryPass !== undefined && index > retryPass.from) || (pending && !marked);

    // `resume` pasa de largo lo que no pregunto. Al editar se vuelve a correr: si pregunta lo decide el paso en `run`
    // con el estado (`requiredOptional` y el tope de la RG 5700), sin `dependsOn`, y el estado nuevo puede pedirlo.
    if (resumeAt > index && stored === NOT_ASKED) {
      index += 1;
      continue;
    }

    const previous = stored === NOT_ASKED ? undefined : stored;

    if (passes && previous) {
      // Recompuesto sobre el estado actual (`reapply`): queda como su respuesta, sin hacer olvidar a los que dependen.
      const reapplied = step.reapply?.(state, previous, memo) ?? previous;

      history.push({ index, state });
      answers.set(step.name, reapplied);
      state = { ...state, ...reapplied };
      index += 1;
      continue;
    }

    if (resumeAt === index && options.resume) {
      const { fields, message } = options.resume;

      failure = { answer: previous, fields, index, key: fields.join(','), message };
    }

    resumeAt = -1;

    const retry = failure?.index === index ? failure : undefined;

    failure = undefined;

    // De vuelta por `finalize` (no por `resume`), el estado que no lo paso: lo que sigue pasa con eso (TUI-50).
    const failedState = retry && retryPass?.from === index ? retryPass.before : undefined;
    const result = await step.run(state, {
      error: retry?.message,
      failedFields: retry?.fields,
      failedState,
      memo,
      previous,
    });

    if (result === BACK && editing) {
      // Al editar, Esc vuelve a la pregunta editada anterior; desde la primera, se descarta todo y se reabre la lista.
      const asked = editing.stack.pop();

      if (asked) {
        ({ index, state } = asked);
        history.length = asked.historyLength;
      } else {
        discardEdit(editing);
        editing = undefined;
      }

      continue;
    }

    if (result === BACK) {
      const last = history.pop();

      // Con Esc se vuelve a navegar como siempre: lo que sigue se vuelve a preguntar.
      retryPass = undefined;

      if (!last) {
        return undefined;
      }

      // De vuelta desde la vista previa: si la misma respuesta vuelve a fallar, `finalize` vuelve a llevar al dueño.
      insisted.clear();
      ({ index, state } = last);
      continue;
    }

    if (retry && isDeepStrictEqual(retry.answer, result)) {
      insisted.add(retry.key);
    }

    if (result === NOT_ASKED) {
      answers.set(step.name, NOT_ASKED as Partial<S>);
    } else {
      if (editing) {
        editing.asked.add(index);
        editing.stack.push({ historyLength: history.length, index, state });
      }

      history.push({ index, state });
      answer(step, previous, result);
    }

    index += 1;
  }
}
