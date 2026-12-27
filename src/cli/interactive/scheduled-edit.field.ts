import { isDeepStrictEqual } from 'node:util';

import {
  BACK,
  type Back,
  runWizard,
  type StepMemo,
  type WizardDependency,
  type WizardStep,
} from '../../modules/interactive/wizard';
import type { StoredPending } from '../../modules/pending/pending-store';
import { noticePanel, writeTerminalOutput } from '../../ui';

import type { InteractiveSession } from './session';

/* Un dato de la lista de "Editar": su valor, su pregunta y los flags de `arcli programadas editar` que lo dicen. */

/** Para describir un valor fuera del asistente: nada respondido antes. */
export const NO_MEMO: StepMemo = { get: () => undefined, set: () => undefined };

/** Los flags de un dato cambiado; vacío, el dato queda como estaba programado. */
export type Flags = readonly string[];

export interface Field {
  readonly id: string;
  readonly label: string;
  /** El valor con lo cambiado hasta ahora. */
  readonly value: string;
  /** Pregunta el dato nuevo. */
  readonly ask: () => Promise<Back | Flags>;
}

export interface Editing {
  /** Lo programado, con lo cambiado. */
  readonly shown: StoredPending;
  readonly original: StoredPending;
  readonly session: InteractiveSession;
}

interface FieldDef<V> {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  /** Como estaba programado: volver a ese valor es no cambiarlo. */
  readonly original: V;
  /** Como está con lo cambiado: de ahí arranca la pregunta. */
  readonly current: V;
  readonly ask: (current: V) => Promise<Back | V>;
  /** Los flags que dicen ese valor. Vacío: no hay con qué decirlo. */
  readonly flags: (value: V) => Flags;
  /** Si es el mismo valor; sin esto, los que dan los mismos flags. */
  readonly same?: (value: V, original: V) => boolean;
}

/** La comparación es siempre contra lo programado, no contra lo ya cambiado: Enter sobre un cambio lo conserva. */
export function defineField<V>({ ask, current, flags, id, label, original, same, value }: FieldDef<V>): Field {
  return {
    ask: async () => {
      const answer = await ask(current);

      if (answer === BACK) {
        return BACK;
      }

      if (same ? same(answer, original) : isDeepStrictEqual(flags(answer), flags(original))) {
        return [];
      }

      const written = flags(answer);

      if (written.length === 0) {
        writeTerminalOutput(
          noticePanel('Ese dato no se puede sacar al editar: cancelalo y programalo de nuevo.', 'warning'),
        );

        return BACK;
      }

      return written;
    },
    id,
    label,
    value,
  };
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Si `after` contradice a `before`: solo cuenta lo que está en los dos, lo que la pregunta no toca no es un cambio. */
function differs(before: unknown, after: unknown): boolean {
  if (before === undefined || after === undefined) {
    return false;
  }

  return isRecord(before) && isRecord(after)
    ? Object.keys(before).some((key) => differs(before[key], after[key]))
    : !isDeepStrictEqual(before, after);
}

interface Change {
  readonly after: unknown;
  readonly before: unknown;
}

const fieldOf = (value: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((each, key) => (isRecord(each) ? each[key] : undefined), value);

const isStale = (dependency: WizardDependency, changes: ReadonlyMap<string, Change>): boolean => {
  const name = typeof dependency === 'string' ? dependency : dependency.step;
  const change = changes.get(name);

  if (!change) {
    return false;
  }

  return typeof dependency === 'string'
    ? differs(change.before, change.after)
    : dependency.fields.some((path) => differs(fieldOf(change.before, path), fieldOf(change.after, path)));
};

/**
 * Lo que se responde en esas preguntas, partiendo de `initial`; `previous` marca la respuesta anterior de cada paso.
 * El olvido de `dependsOn` se hace acá y no en `runWizard`: `previous` es el estado entero, no lo que devolvió cada
 * paso, y comparado así todo parecería cambiado (y la cotización guardada no se propondría).
 */
export async function answerOf<S>(
  steps: ReadonlyArray<WizardStep<S>>,
  initial: S,
  previous: Readonly<Record<string, Partial<S>>> = {},
): Promise<Back | S> {
  // Se corren sueltos: lo que miran de un paso que no está se saca.
  const names = new Set(steps.map((step) => step.name));
  const changes = new Map<string, Change>();
  const alone = steps.map((step): WizardStep<S> => ({
    ...step,
    dependsOn: undefined,
    memoOf: step.memoOf !== undefined && names.has(step.memoOf) ? step.memoOf : undefined,
    onlyWhenEdited: undefined,
    run: async (state, options) => {
      const stale = step.dependsOn?.some((each) => isStale(each, changes)) === true;
      const before = stale ? undefined : (options.previous ?? previous[step.name]);
      const answer = await step.run(state, { ...options, previous: before });

      changes.delete(step.name);

      if (answer !== BACK && before !== undefined) {
        changes.set(step.name, { after: answer, before });
      }

      return answer;
    },
  }));
  const state = await runWizard<S>(alone, initial);

  return state ?? BACK;
}
