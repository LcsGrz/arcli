import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { BACK, NOT_ASKED, runWizard, type StepMemo, type WizardStep } from '../../../modules/interactive/wizard';

/*
 * Los tests al azar del navegador (NAV-0, `navigator.property.test.ts`) para la accion "editar" de "No, editar datos"
 * (TUI-29): en cada "¿Emitimos?", confirmar, volver o marcar un subconjunto de los datos editables, y en cada pregunta,
 * responder o volver. Aparte de aquel archivo porque no corre los flujos reales y aquel ya llega al tope de lineas.
 *
 * En el PR 1 de TUI-29 ningun paso real declara `edit`, asi que la accion se prueba con un asistente falso que tiene lo
 * que la complica: un dato que depende de otro (`dependsOn`), uno que aparece o desaparece segun otro (`skip`), un grupo
 * (dos pasos con el mismo id), un paso `auto`, uno sin `edit`, uno que decide en `run` si pregunta (`NOT_ASKED`, como
 * `requiredOptional` con el tope de la RG 5700) y uno cuyas respuestas validas salen de otro paso. Cuando los flujos declaren `edit` (PR 2 y 3), el
 * asistente al azar de `random-assistant.ts` tiene que poder elegir "No, editar datos" en los flujos de
 * `navigator.property.test.ts`.
 */

type EditState = Readonly<Record<string, unknown>>;

type EditableStep = WizardStep<EditState>;

const runEditable = runWizard<EditState>;

/** El dni pregunta solo desde el tope: si no, no pregunta (`NOT_ASKED`), sin `dependsOn`, como `requiredOptional`. */
const dniApplies = (state: EditState): boolean => state.monto === '200';

/** El detalle valido segun la moneda: lo valida contra otro paso, asi que declara `dependsOn`. */
const detailsFor = (state: EditState): readonly string[] => (state.moneda === 'DOL' ? ['u1', 'u2'] : ['p1', 'p2']);

/** `WizardStep` con `reapply` (TUI-29 PR 2a). Cuando el motor lo declare, alcanza con `EditableStep`. */
type ReapplyStep = EditableStep & {
  readonly reapply?: (state: EditState, previous: Partial<EditState>, memo: StepMemo) => Partial<EditState>;
};

/** Un paso del asistente falso, con las respuestas que puede dar (o, con una funcion, segun el estado). */
interface FlowEntry {
  readonly answers?: readonly string[] | ((state: EditState) => readonly string[]);
  /** Sin pregunta en este estado: el paso devuelve `NOT_ASKED`. */
  readonly notAsked?: (state: EditState) => boolean;
  readonly step: Omit<ReapplyStep, 'run'>;
  /** Lo que escribe con la respuesta: por defecto, el campo con su nombre. */
  readonly write?: (state: EditState, answer: string) => Partial<EditState>;
}

type EditFlow = readonly FlowEntry[];

const writeOf = (entry: FlowEntry, state: EditState, answer: string | undefined): Partial<EditState> =>
  entry.write && answer !== undefined ? entry.write(state, answer) : { [entry.step.name]: answer };

/** Los pasos del asistente falso. */
const EDIT_FLOW: EditFlow = [
  { answers: ['a', 'b'], step: { edit: { describe: (s) => String(s.tipo), id: 'tipo', label: 'Tipo' }, name: 'tipo' } },
  {
    answers: ['d1', 'd2'],
    step: {
      dependsOn: ['tipo'],
      edit: { describe: (s) => String(s.doc), id: 'doc', label: 'Documento' },
      name: 'doc',
      skip: (s) => s.tipo === 'a',
    },
  },
  {
    answers: ['PES', 'DOL'],
    step: {
      edit: { describe: (s) => `${String(s.moneda)} ${String(s.monto)}`, id: 'importe', label: 'Importe' },
      name: 'moneda',
    },
  },
  {
    answers: ['100', '200'],
    step: { edit: { describe: () => '', id: 'importe', label: 'Importe' }, name: 'monto' },
  },
  { step: { auto: (s) => ({ total: `${String(s.moneda)} ${String(s.monto)}` }), name: 'total' } },
  { answers: ['dni1', 'dni2'], notAsked: (s) => !dniApplies(s), step: { name: 'dni' } },
  {
    answers: ['c1', 'c2'],
    step: {
      dependsOn: [{ fields: ['moneda'], step: 'moneda' }],
      edit: { describe: (s) => String(s.cotizacion), id: 'cotizacion', label: 'Cotización' },
      name: 'cotizacion',
      skip: (s) => s.moneda !== 'DOL',
    },
  },
  { answers: detailsFor, step: { dependsOn: [{ fields: ['moneda'], step: 'moneda' }], name: 'detalle' } },
  { answers: ['n1', 'n2'], step: { name: 'nota' } },
];

const groupOf = (state: Partial<EditState>): Readonly<Record<string, unknown>> =>
  (state.grupo ?? {}) as Readonly<Record<string, unknown>>;

/**
 * El asistente falso con un objeto anidado escrito por dos pasos (TUI-29 PR 2a), como `advanced` con un dato editable
 * y el grupo de opcionales: `base` (editable) escribe `grupo.base` y `extra`, al final y sin `edit`, escribe `grupo`
 * entero. Con `reapply`, `extra` conserva su campo sobre el `grupo` actual; sin eso, al editar `base` lo pisaria.
 */
const NESTED_FLOW: EditFlow = [
  EDIT_FLOW[0] as FlowEntry,
  {
    answers: ['b1', 'b2'],
    step: { edit: { describe: (s) => String(groupOf(s).base), id: 'base', label: 'Base' }, name: 'base' },
    write: (s, answer) => ({ grupo: { ...groupOf(s), base: answer } }),
  },
  ...EDIT_FLOW.slice(1),
  {
    answers: ['e1', 'e2'],
    step: {
      name: 'extra',
      reapply: (s, previous) => ({ grupo: { ...groupOf(s), extra: groupOf(previous).extra } }),
    },
    write: (s, answer) => ({ grupo: { ...groupOf(s), extra: answer } }),
  },
];

/** Los pasos que pueden preguntarse sin estar marcados: los que dependen de otro o aparecen segun otro. */
const ASKED_WITHOUT_MARK = new Set(['doc', 'cotizacion', 'dni', 'detalle']);

/**
 * Lo que daria recorrer el flujo a mano con la ultima respuesta de cada paso. Un paso que no pregunto no tiene: lo que
 * respondio antes queda solo si el motor lo paso sin preguntar, porque nada declara que dejo de aplicar.
 */
function walkByHand(flow: EditFlow, latest: ReadonlyMap<string, string>): EditState {
  let state: EditState = {};

  for (const entry of flow) {
    const { step } = entry;
    const memo = { get: () => undefined, set: () => undefined };

    if (step.skip?.(state, memo)) {
      continue;
    }

    const automatic = step.auto?.(state, memo);

    if (!automatic && !latest.has(step.name)) {
      continue;
    }

    state = { ...state, ...(automatic ?? writeOf(entry, state, latest.get(step.name))) };
  }

  return state;
}

/** Una corrida del asistente falso: responde, vuelve, confirma o edita al azar, y controla cada confirmacion. */
async function walkEditing(g: fc.GeneratorValue, flow: EditFlow = EDIT_FLOW): Promise<number> {
  const latest = new Map<string, string>();
  let beforeEdit: { readonly ids: readonly string[]; readonly latest: Map<string, string> } | undefined;
  let marked: ReadonlySet<string> | undefined;
  let questions = 0;
  let confirms = 0;
  let edits = 0;
  /** Despues de `{ edit }` el asistente tiene que volver a "¿Emitimos?", con los datos nuevos o los de antes. */
  let pendingEdit = false;
  const steps: EditableStep[] = flow.map((entry) => ({
    ...entry.step,
    run: async (state) => {
      const { answers, notAsked, step } = entry;

      questions += 1;

      // Corre sin preguntar: ni Esc ni respuesta.
      if (notAsked?.(state)) {
        latest.delete(step.name);

        return NOT_ASKED;
      }

      if (marked) {
        expect(
          marked.has(step.name) || ASKED_WITHOUT_MARK.has(step.name),
          `${step.name} se pregunto sin estar marcado`,
        ).toBe(true);
      }

      // Sin tope, una corrida podria ir y volver sin terminar: pasado el tope, vuelve hasta salir.
      if (questions > 200 || g(fc.integer, { max: 99, min: 0 }) < 20) {
        return BACK;
      }

      const answer = g(fc.constantFrom, ...(typeof answers === 'function' ? answers(state) : (answers ?? ['ok'])));

      latest.set(step.name, answer);

      return writeOf(entry, state, answer);
    },
  }));

  await runEditable(steps, {}, new Map(), {
    confirm: async (state, context) => {
      confirms += 1;
      pendingEdit = false;

      // Esc en la primera pregunta editada: lo respondido en el paso de edicion no cuenta.
      if (context?.reopen && beforeEdit) {
        expect(context.reopen.marked, 'la lista no reabre con lo marcado').toEqual(beforeEdit.ids);
        latest.clear();
        beforeEdit.latest.forEach((value, key) => latest.set(key, value));
      }

      marked = undefined;
      expect(state, 'lo confirmado no es lo de recorrer el flujo a mano').toEqual(walkByHand(flow, latest));
      expect(!dniApplies(state) || 'dni' in state, 'el dni aplica y no se pregunto').toBe(true);
      expect(detailsFor(state), 'el detalle paso sin preguntar y ya no vale').toContain(state.detalle);

      const ids = (context?.editable ?? []).map(({ id }) => id);
      const action =
        questions > 200 || confirms > 6 ? 'emitir' : g(fc.constantFrom, 'emitir', 'volver', 'editar', 'editar');

      if (action === 'volver') {
        return BACK;
      }

      if (action === 'emitir' || ids.length === 0) {
        return undefined;
      }

      const edit = g(fc.subarray, ids, { minLength: 1 });

      edits += 1;
      pendingEdit = true;
      beforeEdit = { ids: edit, latest: new Map(latest) };
      marked = new Set(
        flow.filter(({ step }) => step.edit && edit.includes(step.edit.id)).map(({ step }) => step.name),
      );

      return { edit };
    },
  });

  expect(pendingEdit, 'despues de editar no volvio a "¿Emitimos?"').toBe(false);

  return edits;
}

describe('asistente al azar: "No, editar datos" (TUI-29)', () => {
  it('criterio 10: editar al azar pregunta solo lo marcado y lo que depende, y confirma lo mismo que recorrer el flujo a mano', async () => {
    let edits = 0;

    await fc.assert(
      fc.asyncProperty(fc.gen(), async (g) => {
        edits += await walkEditing(g);
      }),
      { endOnFailure: true, numRuns: 300, seed: 20261127 },
    );

    // Si casi ninguna corrida edita, la propiedad no prueba nada.
    expect(edits, 'pocas ediciones').toBeGreaterThanOrEqual(50);
  });

  // Tests primero (TUI-29): pasa a it() al implementarlo.
  it.fails(
    'criterio 10 (PR 2a): con un objeto anidado que un paso posterior reaplica (`reapply`), editar sigue dando lo de recorrer el flujo a mano',
    async () => {
      let edits = 0;

      await fc.assert(
        fc.asyncProperty(fc.gen(), async (g) => {
          edits += await walkEditing(g, NESTED_FLOW);
        }),
        { endOnFailure: true, numRuns: 300, seed: 20261128 },
      );

      expect(edits, 'pocas ediciones').toBeGreaterThanOrEqual(50);
    },
  );
});
