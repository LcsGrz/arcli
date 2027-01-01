import { BACK } from '../../../modules/interactive/wizard';
import { stripAnsi } from '../../../ui';
import type { FilterListRow } from '../prompts';
import { textQuestion } from '../text-question';

import { type ChooseOrTypeStepOptions, createScript, failOnUnusedAnswers, type ScriptedAnswer } from './script';

/**
 * Las preguntas de los tests de TUI-38 (punto de venta desde la lista de ARCA): cada pregunta se responde por lo que
 * pregunta y no por su orden, porque el punto de venta puede quedar antes o después de elegir el comprobante (en la E
 * tiene que ser después: hasta elegirla no se sabe que la lista es la de WSFEX). Lo que no tiene respuesta corta la
 * pregunta y queda en `failures`, porque el menú del asistente muestra el error y sigue.
 *
 * Va aparte del test porque lo importa el `vi.mock` de `../prompts`.
 */

export type Answers = ReadonlyArray<readonly [RegExp, ReadonlyArray<ScriptedAnswer>]>;

/** Una pregunta que se hizo: el mensaje y, si fue una lista donde también se escribe, sus filas y opciones. */
export interface Asked {
  readonly kind: 'chooseOrTypeStep' | 'other' | 'text';
  readonly message: string;
  readonly options?: ChooseOrTypeStepOptions<unknown>;
  readonly rows?: ReadonlyArray<FilterListRow<unknown>>;
  /** Lo que llevaba escrito stdout al hacer la pregunta (para ver qué se mostró antes). */
  readonly stdoutBefore: string;
}

interface State {
  answers: Array<{ readonly question: RegExp; readonly queue: ScriptedAnswer[] }>;
  asked: Asked[];
  failures: string[];
  onAsk: (message: string) => void;
  stdout: () => string;
}

const state: State = { answers: [], asked: [], failures: [], onAsk: () => undefined, stdout: () => '' };

const withQueues = (answers: Answers): State['answers'] =>
  answers.map(([question, queue]) => ({ question, queue: [...queue] }));

/**
 * Empieza un guion nuevo. `stdout` da lo escrito hasta ahora; `onAsk` corre antes de responder y, si lanza, corta. El
 * test falla si queda una respuesta sin usar, salvo las de `optional`: las de preguntas que pueden no hacerse, que
 * responden si ninguna de `answers` coincide.
 */
export function startAnswers(
  answers: Answers,
  options: {
    readonly onAsk?: (message: string) => void;
    readonly optional?: Answers;
    readonly stdout: () => string;
  },
): State {
  const required = withQueues(answers);

  state.answers = [...required, ...withQueues(options.optional ?? [])];
  state.asked = [];
  state.failures = [];
  state.onAsk = options.onAsk ?? (() => undefined);
  state.stdout = options.stdout;

  failOnUnusedAnswers(() => required.flatMap(({ question, queue }) => queue.map(() => String(question))));

  return state;
}

/** La siguiente respuesta para `message`, como un guion de un paso que entienden los métodos de `createScript`. */
function nextFor(message: string, record: Omit<Asked, 'message' | 'stdoutBefore'>) {
  const plain = stripAnsi(message);

  state.asked.push({ ...record, message: plain, stdoutBefore: state.stdout() });
  state.onAsk(plain);

  const entry = state.answers.find(({ question, queue }) => queue.length > 0 && question.test(plain));

  if (!entry) {
    const failure = `Pregunta sin respuesta en el guion: "${plain}"`;

    state.failures.push(failure);
    throw new Error(failure);
  }

  return createScript([[entry.question, entry.queue.shift() as ScriptedAnswer]]);
}

/** Corre la respuesta y, si el guion la rechaza (una opción que no está, un texto inválido), lo anota. */
async function answering<R>(run: () => Promise<R> | R): Promise<R> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Error && error.name !== 'ExitPromptError') {
      state.failures.push(error.message);
    }

    throw error;
  }
}

/** Las preguntas a la lista o al texto del punto de venta, en orden. */
export function pointOfSaleQuestions(question: RegExp): Asked[] {
  return state.asked.filter((asked) => question.test(asked.message));
}

/** El modulo `../prompts` para `vi.mock`: solo se reemplaza lo que pregunta. */
export function answeringPrompts(actual: typeof import('../prompts')): typeof import('../prompts') {
  type Script = ReturnType<typeof createScript>;

  return {
    ...actual,
    askText: async (...args: Parameters<Script['askTextStep']>) =>
      answering(() => nextFor(textQuestion(args[0]), { kind: 'text' }).askTextStep(...args)),
    askTextStep: async (...args: Parameters<Script['askTextStep']>) =>
      answering(() => nextFor(textQuestion(args[0]), { kind: 'text' }).askTextStep(...args)),
    chooseFromFilterList: async (...args: Parameters<Script['chooseFromFilterList']>) =>
      answering(() => nextFor(args[0], { kind: 'other' }).chooseFromFilterList(...args)),
    chooseManyStep: async (...args: Parameters<Script['chooseManyStep']>) =>
      answering(() => nextFor(args[0], { kind: 'other' }).chooseManyStep(...args)),
    // Esc devuelve lo que dice cada pregunta: "volver" en el asistente, "salir" en el menú.
    chooseOne: async (...args: Parameters<typeof actual.chooseOne>) =>
      answering(async () => {
        const [message, choices, , options] = args;
        const answer = await nextFor(message, { kind: 'other' }).chooseStep(message, choices);

        return answer === BACK ? options?.escapeValue : answer;
      }),
    chooseOrTypeStep: async (...args: Parameters<Script['chooseOrTypeStep']>) =>
      answering(() =>
        nextFor(textQuestion(args[0]), {
          kind: 'chooseOrTypeStep',
          options: args[2] as ChooseOrTypeStepOptions<unknown>,
          rows: args[1],
        }).chooseOrTypeStep(...args),
      ),
    chooseStep: async (...args: Parameters<Script['chooseStep']>) =>
      answering(() => nextFor(args[0], { kind: 'other' }).chooseStep(...args)),
    chooseStepWhileLoading: async (...args: Parameters<Script['chooseStepWhileLoading']>) =>
      createScript([]).chooseStepWhileLoading(...args),
    confirm: async (message: string, yesLabel: string, noLabel?: string) =>
      answering(
        async () =>
          (await nextFor(message, { kind: 'other' }).chooseStep(message, [
            { name: yesLabel, value: true },
            { name: noLabel ?? 'No', value: false },
          ])) === true,
      ),
    editRowsStep: async (...args: Parameters<Script['editRowsStep']>) =>
      answering(() => nextFor(args[0], { kind: 'other' }).editRowsStep(...args)),
    eraseLastAnswer: () => undefined,
    fitPageSize: () => 12,
  } as unknown as typeof actual;
}
