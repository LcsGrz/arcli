import { describe, expect, it } from 'vitest';

import { BACK, runWizard, type WizardConfirmResult, type WizardFinalize, type WizardStep } from '../wizard';

/*
 * `finalize` con una respuesta propuesta (`propose`): vuelve al dueño del campo como siempre y el dueño recibe lo
 * propuesto en `proposed`, solo en esa vuelta. Pasos falsos: `monto` (el dueño, que arranca con lo propuesto), `nota`
 * (que pasa despues del dueño con `reapply`) y la confirmacion.
 */

type State = Readonly<Record<string, number | string | undefined>>;

interface MontoRun {
  readonly proposed: unknown;
  readonly previous: unknown;
  readonly error: string | undefined;
}

/** `monto` responde segun el guion, usando lo propuesto como arranque si llega; `nota` anota cuantas veces se pregunta. */
function build(montos: Array<number | typeof BACK>) {
  const runs: MontoRun[] = [];
  const reapplied: State[] = [];
  let notaAsked = 0;
  const monto: WizardStep<State> = {
    name: 'monto',
    run: async (_state, { error, previous, proposed }) => {
      runs.push({ error, previous: previous?.monto, proposed: proposed?.monto });

      // Enter sin escribir: lo propuesto o, si no, lo de antes.
      const answer = montos.shift();

      if (answer === BACK) {
        return BACK;
      }

      return { monto: answer ?? (proposed?.monto as number | undefined) ?? (previous?.monto as number | undefined) };
    },
    writes: ['monto'],
  };
  const nota: WizardStep<State> = {
    name: 'nota',
    reapply: (state, previous) => {
      reapplied.push(state);

      return previous;
    },
    run: async () => {
      notaAsked += 1;

      return { nota: 'ok' };
    },
  };

  return { asked: () => notaAsked, monto, nota, reapplied, runs };
}

/** Propone 1762 mientras el monto no sea ese y la marca siga; con otro monto escrito no vuelve a proponer. */
const proposing = (): WizardFinalize<State> => {
  let delivered = false;

  return (state) => {
    if (delivered || state.monto === 1762) {
      return undefined;
    }

    delivered = true;

    return { field: 'monto', message: 'Usá $ 1.762 como monto total.', propose: { monto: 1762 } };
  };
};

describe('runWizard: finalize propone una respuesta al dueño', () => {
  it('el dueño la recibe en `proposed` con el error, solo en esa vuelta, y lo que sigue pasa sin preguntar', async () => {
    const { asked, monto, nota, reapplied, runs } = build([2000, 1762]);
    const confirmed: unknown[] = [];

    const state = await runWizard([monto, nota], {}, new Map(), {
      confirm: async (current) => {
        confirmed.push(current.monto);

        return undefined;
      },
      finalize: proposing(),
    });

    expect(state).toEqual({ monto: 1762, nota: 'ok' });
    expect(runs).toEqual([
      { error: undefined, previous: undefined, proposed: undefined },
      { error: 'Usá $ 1.762 como monto total.', previous: 2000, proposed: 1762 },
    ]);
    // La nota se pregunta una vez; después del dueño pasa con su respuesta, recompuesta con `reapply`.
    expect(asked()).toBe(1);
    expect(reapplied).toEqual([{ monto: 1762 }]);
    expect(confirmed).toEqual([1762]);
  });

  it('otro paso, antes o después del dueño, nunca recibe `proposed`', async () => {
    const { monto, nota } = build([2000, 1762]);
    const received: Array<[string, unknown]> = [];
    const spy = (name: string): WizardStep<State> => ({
      name,
      reapply: (_state, previous) => previous,
      run: async (_state, { proposed }) => {
        received.push([name, proposed]);

        return { [name]: 'ok' };
      },
    });

    const state = await runWizard([spy('antes'), monto, spy('despues'), nota], {}, new Map(), {
      finalize: proposing(),
    });

    expect(state).toMatchObject({ monto: 1762 });
    // Cada uno se pregunta una vez, sin propuesta: en la vuelta del dueño pasan con su respuesta (`reapply`).
    expect(received).toEqual([
      ['antes', undefined],
      ['despues', undefined],
    ]);
  });

  it('Esc en el dueño vuelve atrás como siempre, y al avanzar de nuevo ya no llega lo propuesto', async () => {
    const { monto, nota, runs } = build([2000, BACK, 3000]);
    const inicio: WizardStep<State> = { name: 'inicio', run: async () => ({ inicio: 'x' }) };

    const state = await runWizard([inicio, monto, nota], {}, new Map(), { finalize: proposing() });

    // Esc en la propuesta vuelve a `inicio`; al avanzar, `monto` se pregunta sin propuesta, y con 3000 `finalize` no
    // vuelve a proponer lo mismo (ya lo entregó).
    expect(state).toEqual({ inicio: 'x', monto: 3000, nota: 'ok' });
    expect(runs.map(({ proposed }) => proposed)).toEqual([undefined, 1762, undefined]);
  });

  it('desde "No, editar datos": al terminar la edicion, finalize propone y el dueño lo recibe', async () => {
    const { monto, nota, runs } = build([1762, 1762]);
    const edit = { describe: (state: State) => String(state.monto), id: 'monto', label: 'Monto' };
    const editable: WizardStep<State> = { ...monto, edit };
    let proposedOnce = false;
    // Propone solo después de editar: la primera pasada ya pasa el control.
    const finalize: WizardFinalize<State> = (state) => {
      if (!proposedOnce && state.editado === 'si') {
        proposedOnce = true;

        return { field: 'monto', message: 'Usá $ 500.', propose: { monto: 500 } };
      }

      return undefined;
    };
    const marcar: WizardStep<State> = {
      name: 'marca',
      run: async () => ({ editado: 'si' }),
      edit: { ...edit, id: 'marca' },
    };
    const results: WizardConfirmResult[] = [{ edit: ['marca'] }, undefined];

    await runWizard([editable, marcar, nota], {}, new Map(), {
      confirm: async () => results.shift(),
      finalize,
    });

    expect(runs.map(({ error, proposed }) => [error, proposed])).toEqual([
      [undefined, undefined],
      ['Usá $ 500.', 500],
    ]);
  });
});
