import { describe, expect, it } from 'vitest';

import {
  BACK,
  NOT_ASKED,
  runWizard,
  type StepMemo,
  type WizardAnswers,
  type WizardConfirmContext,
  type WizardConfirmResult,
  type WizardFinalize,
  type WizardStep,
} from '../wizard';

/*
 * TUI-29 PR 1, "No, editar datos": el paso de edicion del motor, con pasos falsos. Desde "¿Emitimos?" (`confirm`) se
 * marcan datos (`{ edit: ids }`) y se pregunta solo eso, con lo que depende de eso; el resto pasa sin preguntar.
 */

type State = Readonly<Record<string, unknown>>;
type Script = Array<string | typeof BACK | typeof NOT_ASKED>;
type ConfirmContext = WizardConfirmContext;
type ConfirmResult = WizardConfirmResult;
type EditableStep = WizardStep<State>;

const runEditable = runWizard<State>;

interface Run {
  readonly error?: string;
  readonly name: string;
  readonly previous?: unknown;
  readonly state: State;
}

/**
 * Pasos que contestan segun el guion (sin guion, "ok"), escriben el campo con su nombre, guardan la respuesta en el memo
 * y anotan lo que reciben. Como los de `wizard.engine.test.ts`.
 */
function scriptedSteps(
  script: Record<string, Script>,
  shape: Record<string, Partial<Omit<EditableStep, 'name' | 'run'>>>,
) {
  const runs: Run[] = [];
  const steps: EditableStep[] = Object.entries(shape).map(([name, extra]) => ({
    name,
    writes: [name],
    ...extra,
    run: async (state, { error, memo, previous }) => {
      runs.push({ error, name, previous: previous?.[name], state });

      const answer = script[name]?.shift() ?? 'ok';

      if (answer === NOT_ASKED) {
        return NOT_ASKED;
      }

      memo.set(answer === BACK ? 'a medias' : answer);

      return answer === BACK ? BACK : { [name]: answer };
    },
  }));

  return { runs, steps };
}

/** Un dato editable que se muestra como `<etiqueta>: <campo>`. */
const editAs = (id: string, label = id, field = id) => ({
  describe: (state: State) => `${label}: ${String(state[field])}`,
  id,
  label,
});

/** `confirm` que responde en orden y anota lo que recibe. Sin respuestas, confirma. */
function scriptedConfirm(...results: ConfirmResult[]) {
  const calls: Array<{ readonly context: ConfirmContext; readonly state: State }> = [];
  const confirm = async (state: State, context: ConfirmContext): Promise<ConfirmResult> => {
    calls.push({ context, state });

    return results.shift();
  };

  return { calls, confirm };
}

/** Lo que se pregunto despues de las primeras `firstPass` preguntas (la primera pasada): nombre y respuesta anterior. */
const askedAfter = (runs: readonly Run[], firstPass: number) =>
  runs.slice(firstPass).map(({ name, previous }) => [name, previous]);

describe('runWizard: datos editables en "¿Emitimos?" (TUI-29)', () => {
  it('criterio 2: `editable` lista los pasos respondidos con `edit`, uno por id y en orden, con `describe` del estado final', async () => {
    const { steps } = scriptedSteps(
      { cot: [NOT_ASKED], f: ['uno'], g: ['dos'], monto: ['100'] },
      {
        monto: { edit: editAs('monto', 'Monto total') },
        salteado: { edit: editAs('salteado'), skip: () => true },
        automatico: { auto: () => ({ automatico: 'solo' }), edit: editAs('automatico') },
        cot: { edit: editAs('cot') },
        sinEdit: {},
        // Un grupo: los dos pasos con el mismo id son un solo dato, que describe el primero con el estado final.
        f: { edit: { describe: (state) => `${String(state.f)} y ${String(state.g)}`, id: 'grupo', label: 'Grupo' } },
        g: { edit: { describe: () => 'el segundo no se usa', id: 'grupo', label: 'Grupo' } },
      },
    );
    const { calls, confirm } = scriptedConfirm();

    await runEditable(steps, {}, new Map(), { confirm });

    expect(calls[0]?.context?.editable).toEqual([
      { id: 'monto', label: 'Monto total', value: 'Monto total: 100' },
      { id: 'grupo', label: 'Grupo', value: 'uno y dos' },
    ]);
  });

  it('criterio 3: `{ edit: [monto] }` pregunta solo el monto, con su respuesta anterior, y confirma el monto nuevo', async () => {
    const { runs, steps } = scriptedSteps(
      { monto: ['100', '250'] },
      { tipo: {}, monto: { edit: editAs('monto') }, fecha: { edit: editAs('fecha') }, nota: {} },
    );
    const { calls, confirm } = scriptedConfirm({ edit: ['monto'] });

    const result = await runEditable(steps, {}, new Map(), { confirm });

    expect(askedAfter(runs, 4)).toEqual([['monto', '100']]);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.state).toEqual({ fecha: 'ok', monto: '250', nota: 'ok', tipo: 'ok' });
    expect(result).toEqual({ fecha: 'ok', monto: '250', nota: 'ok', tipo: 'ok' });
  });

  it('criterio 4: pregunta tambien lo que depende de lo editado y lo que ahora aplica; lo que deja de aplicar no queda', async () => {
    const { runs, steps } = scriptedSteps(
      { dep: ['x', 'y'], nuevo: ['n'], tipo: ['a', 'b'], viejo: ['v'] },
      {
        tipo: { edit: editAs('tipo') },
        dep: { dependsOn: ['tipo'] },
        // Antes se salteaba (tipo a): con tipo b aplica y no tiene respuesta.
        nuevo: { skip: (state) => state.tipo !== 'b' },
        // Antes aplicaba: con tipo b deja de aplicar.
        viejo: { skip: (state) => state.tipo !== 'a' },
        otro: {},
      },
    );
    const { calls, confirm } = scriptedConfirm({ edit: ['tipo'] });

    await runEditable(steps, {}, new Map(), { confirm });

    expect(askedAfter(runs, 4)).toEqual([
      ['tipo', 'a'],
      ['dep', undefined],
      ['nuevo', undefined],
    ]);
    expect(calls[1]?.state).toEqual({ dep: 'y', nuevo: 'n', otro: 'ok', tipo: 'b' });
  });

  it('criterio 5: un grupo (dos pasos con el mismo id) marcado pregunta los dos', async () => {
    const { runs, steps } = scriptedSteps(
      { moneda: ['PES', 'DOL'], monto: ['100', '80'] },
      {
        tipo: {},
        moneda: { edit: editAs('importe', 'Importe', 'monto') },
        monto: { edit: editAs('importe', 'Importe', 'monto') },
        nota: {},
      },
    );
    const { calls, confirm } = scriptedConfirm({ edit: ['importe'] });

    await runEditable(steps, {}, new Map(), { confirm });

    expect(askedAfter(runs, 4)).toEqual([
      ['moneda', 'PES'],
      ['monto', '100'],
    ]);
    expect(calls[1]?.state).toEqual({ moneda: 'DOL', monto: '80', nota: 'ok', tipo: 'ok' });
  });

  it('criterio 6: Esc en la primera pregunta editada reabre la lista con lo marcado, el mismo estado y las respuestas y memos de antes', async () => {
    // tipo cambia (dep olvida su respuesta y su memo), dep empieza a responder y vuelve, y tipo vuelve: nada de eso queda.
    const { steps } = scriptedSteps(
      { dep: ['x', BACK], tipo: ['a', 'b', BACK] },
      { tipo: { edit: editAs('tipo') }, dep: { dependsOn: ['tipo'] }, monto: { edit: editAs('monto') } },
    );
    const answers: WizardAnswers<State> = new Map();
    const memos = new Map<string, unknown>();
    const { calls, confirm } = scriptedConfirm({ edit: ['tipo', 'monto'] });
    let before: { answers: unknown; memos: unknown } | undefined;

    const result = await runEditable(steps, {}, answers, {
      confirm: async (state, context) => {
        before ??= { answers: structuredClone([...answers]), memos: structuredClone([...memos]) };

        return confirm(state, context);
      },
      memos,
    });

    expect(calls).toHaveLength(2);
    expect(calls[1]?.context?.reopen).toEqual({ marked: ['tipo', 'monto'] });
    expect(calls[1]?.state).toBe(calls[0]?.state);
    expect([...answers]).toEqual(before?.answers);
    expect([...memos]).toEqual(before?.memos);
    expect(result).toEqual({ dep: 'x', monto: 'ok', tipo: 'a' });
  });

  it('criterio 6: despues del descarte, Esc en "¿Emitimos?" vuelve a la misma pregunta que antes de editar', async () => {
    // La historia vuelve a ser la de antes de editar: sin eso, Esc iria a lo que paso sin preguntar al editar o saldria.
    const { runs, steps } = scriptedSteps(
      { monto: ['100', BACK, '150'], tipo: ['a', 'b', BACK] },
      { tipo: { edit: editAs('tipo') }, nota: {}, monto: { edit: editAs('monto') } },
    );
    const { calls, confirm } = scriptedConfirm({ edit: ['tipo', 'monto'] }, BACK);

    const result = await runEditable(steps, {}, new Map(), { confirm });

    // Primera pasada (tipo, nota, monto), la edicion (tipo b, Esc en monto, Esc en tipo) y, con Esc en el "¿Emitimos?"
    // reabierto, el monto de antes de editar.
    expect(askedAfter(runs, 6)).toEqual([['monto', '100']]);
    expect(runs[6]?.state).toEqual({ nota: 'ok', tipo: 'a' });
    expect(calls).toHaveLength(3);
    expect(calls[2]?.state).toEqual({ monto: '150', nota: 'ok', tipo: 'a' });
    expect(result).toEqual({ monto: '150', nota: 'ok', tipo: 'a' });
  });

  it('criterio 7: Esc en la segunda pregunta editada vuelve a la primera editada, no al paso que paso sin preguntar', async () => {
    const { runs, steps } = scriptedSteps(
      { a: ['1', '2', '3'], c: ['x', BACK, 'y'] },
      { a: { edit: editAs('a') }, medio: {}, c: { edit: editAs('c') }, d: {} },
    );
    const { calls, confirm } = scriptedConfirm({ edit: ['a', 'c'] });

    await runEditable(steps, {}, new Map(), { confirm });

    expect(askedAfter(runs, 4)).toEqual([
      ['a', '1'],
      ['c', 'x'],
      ['a', '2'],
      ['c', 'x'],
    ]);
    expect(calls[1]?.state).toEqual({ a: '3', c: 'y', d: 'ok', medio: 'ok' });
  });

  it('criterio 8: despues de editar, Esc en el "¿Emitimos?" nuevo vuelve a la ultima pregunta del flujo con los datos nuevos', async () => {
    const { runs, steps } = scriptedSteps({ a: ['1', '2'], c: ['x', 'z'] }, { a: { edit: editAs('a') }, b: {}, c: {} });
    const { calls, confirm } = scriptedConfirm({ edit: ['a'] }, BACK);

    await runEditable(steps, {}, new Map(), { confirm });

    // Primera pasada (a, b, c), la edicion (a) y, con Esc en el "¿Emitimos?" nuevo, la ultima pregunta (c).
    expect(askedAfter(runs, 3)).toEqual([
      ['a', '1'],
      ['c', 'x'],
    ]);
    expect(runs[4]?.state).toEqual({ a: '2', b: 'ok' });
    expect(calls).toHaveLength(3);
    expect(calls[2]?.state).toEqual({ a: '2', b: 'ok', c: 'z' });
  });

  it('criterio 9: si `finalize` falla despues de editar, vuelve al dueño del campo aunque no este marcado', async () => {
    // Como la moneda de los opcionales, que lleva al monto: lo editado es la moneda, el que falla es el monto.
    const finalize: WizardFinalize<State> = (state) =>
      state.moneda === 'DOL' && state.monto === '100'
        ? { field: 'monto', message: 'el monto no va en dólares' }
        : undefined;
    const { runs, steps } = scriptedSteps(
      { moneda: ['PES', 'DOL', 'DOL'], monto: ['100', '80'] },
      { monto: {}, moneda: { edit: editAs('moneda') }, nota: {} },
    );
    const { calls, confirm } = scriptedConfirm({ edit: ['moneda'] });

    await runEditable(steps, {}, new Map(), { confirm, finalize });

    expect(runs.slice(3, 5).map(({ error, name }) => [name, error])).toEqual([
      ['moneda', undefined],
      ['monto', 'el monto no va en dólares'],
    ]);
    expect(calls[1]?.state).toEqual({ moneda: 'DOL', monto: '80', nota: 'ok' });
  });

  /** `tipo` editable segun el guion y `doc`, que pregunta solo con `tipo` b y si no da `NOT_ASKED`, como `requiredOptional`. */
  function stateDecidedSteps(tipo: Script, docShape: Partial<Omit<EditableStep, 'name' | 'run'>> = {}) {
    const { runs, steps } = scriptedSteps({ tipo }, { tipo: { edit: editAs('tipo') } });
    const docRuns: State[] = [];
    const doc: EditableStep = {
      name: 'doc',
      writes: ['doc'],
      ...docShape,
      run: async (state) => {
        docRuns.push(state);

        return state.tipo === 'b' ? { doc: `dni de ${String(state.tipo)}` } : NOT_ASKED;
      },
    };

    return { docRuns, runs, steps: [...steps, doc] };
  }

  it('un paso que no pregunto (`NOT_ASKED`) vuelve a correr al editar: con el estado nuevo puede preguntar', async () => {
    // Sin `dependsOn`, como el documento del consumidor final segun el tope de la RG 5700: el estado decide en `run`.
    const { docRuns, runs, steps } = stateDecidedSteps(['a', 'b']);
    const { calls, confirm } = scriptedConfirm({ edit: ['tipo'] });

    await runEditable(steps, {}, new Map(), { confirm });

    expect(runs.map(({ name }) => name)).toEqual(['tipo', 'tipo']);
    expect(docRuns).toEqual([{ tipo: 'a' }, { tipo: 'b' }]);
    expect(calls[1]?.state).toEqual({ doc: 'dni de b', tipo: 'b' });
  });

  it('con `resume`, un paso que no pregunto (`NOT_ASKED`) sigue pasando de largo', async () => {
    const { docRuns, steps } = stateDecidedSteps([]);
    const answers: WizardAnswers<State> = new Map<string, State>([
      ['tipo', { tipo: 'a' }],
      ['doc', NOT_ASKED],
      ['nota', { nota: 'vieja' }],
    ]);
    const nota: EditableStep = { name: 'nota', run: async () => ({ nota: 'n' }), writes: ['nota'] };

    const result = await runEditable([...steps, nota], {}, answers, {
      resume: { fields: ['nota'], message: 'la nota no va' },
    });

    expect(docRuns).toHaveLength(0);
    expect(result).toEqual({ nota: 'n', tipo: 'a' });
  });

  it('un paso que pregunto y con el estado nuevo no pregunta, con `dependsOn`, no deja su respuesta vieja', async () => {
    // El caso inverso: el motor solo sabe que un paso con respuesta dejo de aplicar si lo dice `dependsOn` (o `skip`).
    const { docRuns, steps } = stateDecidedSteps(['b', 'a'], { dependsOn: ['tipo'] });
    const { calls, confirm } = scriptedConfirm({ edit: ['tipo'] });

    await runEditable(steps, {}, new Map(), { confirm });

    expect(calls[0]?.state).toEqual({ doc: 'dni de b', tipo: 'b' });
    expect(docRuns).toEqual([{ tipo: 'b' }, { tipo: 'a' }]);
    expect(calls[1]?.state).toEqual({ tipo: 'a' });
  });

  it('un paso que ya se pregunto al editar se vuelve a preguntar despues de un Esc, sin pasar con la respuesta de la edicion', async () => {
    // tipo b, dep y (dep olvido su respuesta), Esc en fecha y en dep, tipo b otra vez: dep se pregunta con y.
    const { runs, steps } = scriptedSteps(
      { dep: ['x', 'y', BACK, 'z'], fecha: ['f1', BACK, 'f2'], tipo: ['a', 'b', 'b'] },
      { tipo: { edit: editAs('tipo') }, dep: { dependsOn: ['tipo'] }, fecha: { edit: editAs('fecha') } },
    );
    const { calls, confirm } = scriptedConfirm({ edit: ['tipo', 'fecha'] });

    await runEditable(steps, {}, new Map(), { confirm });

    expect(askedAfter(runs, 3)).toEqual([
      ['tipo', 'a'],
      ['dep', undefined],
      ['fecha', 'f1'],
      ['dep', 'y'],
      ['tipo', 'b'],
      ['dep', 'y'],
      ['fecha', 'f1'],
    ]);
    expect(calls[1]?.state).toEqual({ dep: 'z', fecha: 'f2', tipo: 'b' });
  });

  it('Esc en la primera pregunta editada, con varias editadas antes de volver, reabre la lista', async () => {
    // La pila de la edicion arranca vacia: desde la primera editada no hay a donde volver adentro de la edicion.
    const { runs, steps } = scriptedSteps(
      { a: ['1', '2', BACK], c: ['x', BACK] },
      { a: { edit: editAs('a') }, b: {}, c: { edit: editAs('c') } },
    );
    const { calls, confirm } = scriptedConfirm({ edit: ['a', 'c'] });

    await runEditable(steps, {}, new Map(), { confirm });

    expect(askedAfter(runs, 3)).toEqual([
      ['a', '1'],
      ['c', 'x'],
      ['a', '2'],
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.context.reopen).toEqual({ marked: ['a', 'c'] });
    expect(calls[1]?.state).toBe(calls[0]?.state);
  });

  it('lo que se insistio antes de editar no vale para la edicion: si `finalize` falla de nuevo, vuelve al dueño', async () => {
    const finalize: WizardFinalize<State> = (state) =>
      state.monto === '100' ? { field: 'monto', message: 'el monto no va' } : undefined;
    const { runs, steps } = scriptedSteps(
      // El monto se insiste (100 dos veces) y se confirma igual; al editar la nota, finalize vuelve a fallar.
      { monto: ['100', '100', '80'], nota: ['n1', 'n2'] },
      { monto: {}, nota: { edit: editAs('nota') } },
    );
    const { calls, confirm } = scriptedConfirm({ edit: ['nota'] });

    await runEditable(steps, {}, new Map(), { confirm, finalize });

    // Primera pasada con la insistencia (monto, nota, monto con el error) y la edicion (nota): finalize falla de nuevo
    // y vuelve al monto con el error, aunque antes se insistio. Cambia por TUI-50: despues del monto, la nota pasa con
    // su respuesta (antes se volvia a preguntar).
    expect(runs.map(({ error, name }) => [name, error])).toEqual([
      ['monto', undefined],
      ['nota', undefined],
      ['monto', 'el monto no va'],
      ['nota', undefined],
      ['monto', 'el monto no va'],
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.state).toEqual({ monto: '80', nota: 'n2' });
  });

  // Al editar, el paso decide si su aviso cambio comparando con `before`, el estado que llego a "¿Emitimos?" (TUI-29
  // PR 3).
  it('`skipNotice` recibe `{}` al pasar hacia adelante y, al editar, `{ before }` con el estado de antes del pase', async () => {
    const notices: Array<readonly [State, unknown]> = [];
    const { steps } = scriptedSteps(
      { tipo: ['b', 'c'] },
      {
        tipo: { edit: editAs('tipo') },
        aviso: {
          skip: (state) => state.tipo !== 'a',
          skipNotice: async (state, context?: unknown) => {
            notices.push([state, context]);
          },
        },
        nota: {},
      },
    );
    const { confirm } = scriptedConfirm({ edit: ['tipo'] });

    await runEditable(steps, {}, new Map(), { confirm });

    expect(notices).toEqual([
      [{ tipo: 'b' }, {}],
      [{ tipo: 'c' }, { before: { nota: 'ok', tipo: 'b' } }],
    ]);
  });

  it('con `resume`, un paso salteado antes de donde retoma no muestra su aviso (`skipNotice`)', async () => {
    const notices: State[] = [];
    const { steps } = scriptedSteps(
      {},
      {
        tipo: {},
        aviso: {
          skip: () => true,
          skipNotice: async (state) => {
            notices.push(state);
          },
        },
        nota: {},
      },
    );
    const answers: WizardAnswers<State> = new Map<string, State>([
      ['tipo', { tipo: 'a' }],
      ['nota', { nota: 'vieja' }],
    ]);

    await runEditable(steps, {}, answers, { resume: { fields: ['nota'], message: 'la nota no va' } });

    expect(notices).toEqual([]);
  });
});

/*
 * TUI-29 PR 2a: un paso que pasa sin preguntar al editar (o al retomar con `resume`) recompone su respuesta sobre el
 * estado nuevo con `reapply`, en vez de pisar con su copia vieja lo que cambio un paso anterior en un objeto anidado.
 */

type Reapply = NonNullable<EditableStep['reapply']>;

interface Nested {
  readonly x?: string;
  readonly y?: string;
}

const nestedOf = (state: Partial<State>): Nested => (state.obj ?? {}) as Nested;

/** Toma de `previous` solo el `y` del paso y el resto del objeto del estado actual. */
const keepY: Reapply = (state, previous) => ({ obj: { ...nestedOf(state), y: nestedOf(previous).y } });

/**
 * `a` (editable) escribe `obj.x` segun el guion; `b` escribe `obj` entero con su `y` y guarda un memo, como el grupo de
 * opcionales con `advanced`; `c` (editable) escribe `c`. Con `reapply`, `b` lo declara y se anota cada llamada.
 */
function nestedSteps(script: { readonly a: Script; readonly c?: Script }, reapply?: Reapply) {
  const reapplied: Array<{ readonly memo: unknown; readonly previous: Partial<State>; readonly state: State }> = [];
  const a: EditableStep = {
    edit: editAs('a', 'A'),
    name: 'a',
    run: async (state) => {
      const answer = script.a.shift() ?? 'x?';

      return answer === BACK || answer === NOT_ASKED ? BACK : { a: answer, obj: { ...nestedOf(state), x: answer } };
    },
  };
  const b: EditableStep = {
    name: 'b',
    run: async (state, { memo }) => {
      memo.set('memo de b');

      return { obj: { ...nestedOf(state), y: 'yb' } };
    },
    ...(reapply
      ? {
          reapply: (state: State, previous: Partial<State>, memo: StepMemo) => {
            reapplied.push({ memo: memo.get(), previous, state });
            memo.set('reaplicado');

            return reapply(state, previous, memo);
          },
        }
      : {}),
  };
  const c: EditableStep = {
    edit: editAs('c'),
    name: 'c',
    run: async () => {
      const answer = script.c?.shift() ?? 'ok';

      return answer === BACK || answer === NOT_ASKED ? BACK : { c: answer };
    },
    writes: ['c'],
  };

  return { reapplied, steps: [a, b, c] };
}

describe('runWizard: un paso que solo se pregunta al editarlo (`onlyWhenEdited`)', () => {
  const shape = (): Record<string, Partial<Omit<EditableStep, 'name' | 'run'>>> => ({
    tipo: { edit: editAs('tipo') },
    cuenta: { edit: editAs('cuenta'), onlyWhenEdited: () => true },
    monto: { edit: editAs('monto') },
  });

  it('no se pregunta, pero su fila sale en la lista en su lugar, con `describe` del estado final', async () => {
    const { runs, steps } = scriptedSteps({}, shape());
    const { calls, confirm } = scriptedConfirm();

    const result = await runEditable(steps, {}, new Map(), { confirm });

    expect(runs.map(({ name }) => name)).toEqual(['tipo', 'monto']);
    expect(calls[0]?.context.editable.map(({ id, value }) => [id, value])).toEqual([
      ['tipo', 'tipo: ok'],
      ['cuenta', 'cuenta: undefined'],
      ['monto', 'monto: ok'],
    ]);
    expect(result).toEqual({ monto: 'ok', tipo: 'ok' });
  });

  it('marcado, se pregunta; despues es un paso respondido y pasa con su respuesta al editar otro', async () => {
    const { runs, steps } = scriptedSteps({ cuenta: ['nacion'], monto: ['100', '200'] }, shape());
    const { calls, confirm } = scriptedConfirm({ edit: ['cuenta'] }, { edit: ['monto'] });

    const result = await runEditable(steps, {}, new Map(), { confirm });

    expect(askedAfter(runs, 2)).toEqual([
      ['cuenta', undefined],
      ['monto', '100'],
    ]);
    expect(calls[1]?.state).toEqual({ cuenta: 'nacion', monto: '100', tipo: 'ok' });
    expect(result).toEqual({ cuenta: 'nacion', monto: '200', tipo: 'ok' });
  });

  it('Esc en el paso marcado descarta la edicion y vuelve a la lista: sigue sin respuesta', async () => {
    const { steps } = scriptedSteps({ cuenta: [BACK] }, shape());
    const { calls, confirm } = scriptedConfirm({ edit: ['cuenta'] });

    const result = await runEditable(steps, {}, new Map(), { confirm });

    expect(calls[1]?.context.reopen).toEqual({ marked: ['cuenta'] });
    expect(result).toEqual({ monto: 'ok', tipo: 'ok' });
  });

  it('`skip` gana: salteado no se ofrece', async () => {
    const { steps } = scriptedSteps(
      {},
      { ...shape(), cuenta: { edit: editAs('cuenta'), onlyWhenEdited: () => true, skip: () => true } },
    );
    const { calls, confirm } = scriptedConfirm();

    await runEditable(steps, {}, new Map(), { confirm });

    expect(calls[0]?.context.editable.map(({ id }) => id)).toEqual(['tipo', 'monto']);
  });

  it('`resume` no se corta en el paso sin respuesta', async () => {
    const { runs, steps } = scriptedSteps({}, shape());
    const answers: WizardAnswers<State> = new Map([
      ['tipo', { tipo: 'a' }],
      ['monto', { monto: '1' }],
    ]);

    await runEditable(steps, {}, answers, { resume: { fields: ['monto'], message: 'otra vez' } });

    expect(runs.map(({ error, name }) => [name, error])).toEqual([['monto', 'otra vez']]);
  });
});

describe('runWizard: `reapply` al pasar sin preguntar (TUI-29 PR 2a)', () => {
  it('criterio 1: al editar, un paso con `reapply` que pasa sin preguntar escribe lo que devuelve `reapply`, no su respuesta vieja', async () => {
    const { reapplied, steps } = nestedSteps({ a: ['x1', 'x2'] }, keepY);
    const { calls, confirm } = scriptedConfirm({ edit: ['a'] });

    const result = await runEditable(steps, {}, new Map(), { confirm });

    expect(calls[0]?.state.obj).toEqual({ x: 'x1', y: 'yb' });
    expect(calls[1]?.state.obj).toEqual({ x: 'x2', y: 'yb' });
    expect(result?.obj).toEqual({ x: 'x2', y: 'yb' });
    // `reapply` recibe el estado nuevo, la respuesta vieja y el memo del paso.
    expect(reapplied).toEqual([
      { memo: 'memo de b', previous: { obj: { x: 'x1', y: 'yb' } }, state: { a: 'x2', obj: { x: 'x2' } } },
    ]);
  });

  it('criterio 1: sin `reapply`, el paso que pasa sin preguntar escribe su respuesta vieja (el comportamiento de hoy)', async () => {
    const { steps } = nestedSteps({ a: ['x1', 'x2'] });
    const { calls, confirm } = scriptedConfirm({ edit: ['a'] });

    await runEditable(steps, {}, new Map(), { confirm });

    expect(calls[1]?.state).toEqual({ a: 'x2', c: 'ok', obj: { x: 'x1', y: 'yb' } });
  });

  it('criterio 2: con `resume` y sin cambios, `reapply` da el mismo estado que pasar la respuesta guardada', async () => {
    const answers: WizardAnswers<State> = new Map();
    const memos = new Map<string, unknown>();
    const first = await runEditable(nestedSteps({ a: ['x1'] }, keepY).steps, {}, answers, { memos });
    const resume = { fields: ['c'], message: 'la c no va' };
    const plain = await runEditable(nestedSteps({ a: [] }).steps, {}, new Map(answers), {
      memos: new Map(memos),
      resume,
    });
    const resumed = await runEditable(nestedSteps({ a: [] }, keepY).steps, {}, answers, { memos, resume });

    expect(first).toEqual({ a: 'x1', c: 'ok', obj: { x: 'x1', y: 'yb' } });
    expect(resumed).toEqual(plain);
    expect(resumed).toEqual(first);
  });

  it('criterio 2: con `resume`, el paso que pasa sin preguntar tambien usa `reapply`', async () => {
    // Respuestas de afuera que no coinciden: `a` cambio despues de responder `b`. Con `reapply`, `b` toma el `x` de `a`.
    const answers: WizardAnswers<State> = new Map<string, State>([
      ['a', { a: 'x2', obj: { x: 'x2' } }],
      ['b', { obj: { x: 'x1', y: 'yb' } }],
      ['c', { c: 'vieja' }],
    ]);
    const { reapplied, steps } = nestedSteps({ a: [], c: ['nueva'] }, keepY);

    const result = await runEditable(steps, {}, answers, { resume: { fields: ['c'], message: 'la c no va' } });

    expect(result).toEqual({ a: 'x2', c: 'nueva', obj: { x: 'x2', y: 'yb' } });
    expect(reapplied).toHaveLength(1);
  });

  it('criterio 3: `answers` guarda lo reaplicado y una segunda edicion parte de eso', async () => {
    const answers: WizardAnswers<State> = new Map();
    const { reapplied, steps } = nestedSteps({ a: ['x1', 'x2', 'x3'] }, keepY);
    const { calls, confirm } = scriptedConfirm({ edit: ['a'] }, { edit: ['a'] });

    await runEditable(steps, {}, answers, { confirm });

    expect(answers.get('b')).toEqual({ obj: { x: 'x3', y: 'yb' } });
    expect(reapplied.map(({ previous }) => previous)).toEqual([
      { obj: { x: 'x1', y: 'yb' } },
      { obj: { x: 'x2', y: 'yb' } },
    ]);
    expect(calls[2]?.state.obj).toEqual({ x: 'x3', y: 'yb' });
  });

  it('criterio 4: Esc en la primera pregunta editada descarta tambien lo reaplicado: mismo estado y mismos `Map`', async () => {
    // a x2, b se reaplica (y cambia su memo), Esc en c vuelve a a, Esc en a descarta todo.
    const { reapplied, steps } = nestedSteps({ a: ['x1', 'x2', BACK], c: ['c1', BACK] }, keepY);
    const answers: WizardAnswers<State> = new Map();
    const memos = new Map<string, unknown>();
    const { calls, confirm } = scriptedConfirm({ edit: ['a', 'c'] });
    let before: { answers: unknown; memos: unknown } | undefined;

    const result = await runEditable(steps, {}, answers, {
      confirm: async (state, context) => {
        before ??= { answers: structuredClone([...answers]), memos: structuredClone([...memos]) };

        return confirm(state, context);
      },
      memos,
    });

    // Sin esto, el descarte no tiene nada reaplicado que deshacer.
    expect(reapplied, 'b no se reaplico antes del Esc').toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.context.reopen).toEqual({ marked: ['a', 'c'] });
    expect(calls[1]?.state).toBe(calls[0]?.state);
    expect([...answers]).toEqual(before?.answers);
    expect([...memos]).toEqual(before?.memos);
    expect(result).toEqual({ a: 'x1', c: 'c1', obj: { x: 'x1', y: 'yb' } });
  });

  it('lo reaplicado no hace olvidar a los que dependen del paso, aunque difiera de su respuesta vieja', async () => {
    const { reapplied, steps } = nestedSteps({ a: ['x1', 'x2'] }, keepY);
    const answers: WizardAnswers<State> = new Map();
    const dependent: { runs: number } = { runs: 0 };
    const d: EditableStep = {
      dependsOn: ['b'],
      name: 'd',
      run: async (_state, { previous }) => {
        dependent.runs += 1;

        return previous ?? { d: 'd1' };
      },
    };
    const { calls, confirm } = scriptedConfirm({ edit: ['a'] });

    await runEditable([...steps, d], {}, answers, { confirm });

    // `b` paso con otro objeto (el `x` nuevo), pero su valor propio no cambio: `d` conserva su respuesta sin preguntar.
    expect(reapplied).toHaveLength(1);
    expect(answers.get('b')).toEqual({ obj: { x: 'x2', y: 'yb' } });
    expect(dependent.runs).toBe(1);
    expect(calls[1]?.state.d).toBe('d1');
  });

  it('criterio 5: `describe` recibe el memo del paso (con `memoOf`, el del otro paso) y `editable` lo usa', async () => {
    const fromMemo = (id: string) => ({
      describe: (state: State, memo?: StepMemo) => `${String(state[id])} (${memo?.get<string>() ?? 'sin memo'})`,
      id,
      label: id,
    });
    const { steps } = scriptedSteps(
      { a: ['uno'], c: ['tres'] },
      { a: { edit: fromMemo('a') }, c: { edit: fromMemo('c') } },
    );
    // `b` usa el memo de `a` y no escribe en el: describe con lo que guardo `a`.
    const b: EditableStep = { edit: fromMemo('b'), memoOf: 'a', name: 'b', run: async () => ({ b: 'dos' }) };
    const { calls, confirm } = scriptedConfirm();

    await runEditable([steps[0] as EditableStep, b, steps[1] as EditableStep], {}, new Map(), { confirm });

    expect(calls[0]?.context.editable).toEqual([
      { id: 'a', label: 'a', value: 'uno (uno)' },
      { id: 'b', label: 'b', value: 'dos (uno)' },
      { id: 'c', label: 'c', value: 'tres (tres)' },
    ]);
  });
});
