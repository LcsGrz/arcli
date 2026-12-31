import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { InteractiveChoice } from '../choices';
import { composeOptionals, type OptionalGroupMemo } from '../optional-compose';
import {
  describeOptionalGroup,
  type OptionalDef,
  optionalGroup,
  type OptionalGroupDef,
  requiredOptional,
} from '../optional-group';
import {
  BACK,
  type Back,
  runWizard,
  stepMemo,
  type WizardAnswers,
  type WizardConfirmContext,
  type WizardConfirmResult,
  type WizardStep,
} from '../wizard';

/** Opcionales sinteticos: `z` no es de nadie (un paso de P lo escribe igual, y no tiene que llegar). */
interface Values {
  readonly p?: string;
  readonly q?: string;
  readonly r?: string;
  readonly r2?: string;
  readonly z?: string;
}

/** Que se ofrece: Q y R dependen del contexto, P siempre. */
interface Context {
  /** Con `requiredOptional`: R es obligatorio. */
  readonly mustR?: boolean;
  readonly q: boolean;
  readonly r: boolean;
  /** De donde sale el valor inicial de Q, para `resetWhen`. */
  readonly source?: string;
}

type Key = 'p' | 'q' | 'r';

interface Parent {
  readonly context: Context;
  readonly values: Values;
}

type Script = Array<string | typeof BACK>;

/** Preguntas que contestan segun el guion de cada una (sin guion, "v") y anotan lo que reciben como ultima respuesta. */
function catalog(script: Record<string, Script> = {}) {
  const seen: Array<[string, string | undefined]> = [];
  const ask =
    (name: keyof Values, extra: Partial<Values> = {}): WizardStep<Values>['run'] =>
    async (_state, { previous }) => {
      seen.push([name, previous?.[name]]);

      const answer = script[name]?.shift() ?? 'v';

      return answer === BACK ? BACK : { ...extra, [name]: answer };
    };
  const options: Array<OptionalDef<Key, Values, Context>> = [
    {
      available: () => true,
      describe: (current) => current.p ?? 'sin p',
      key: 'p',
      label: 'P',
      owns: ['p'],
      steps: () => [{ name: 'p', run: ask('p', { z: 'se filtra' }) }],
    },
    {
      available: (context) => context.q,
      cleared: () => ({ q: undefined }),
      describe: (current) => current.q ?? 'sin q',
      key: 'q',
      label: 'Q',
      owns: ['q'],
      steps: () => [{ name: 'q', run: ask('q') }],
    },
    {
      available: (context) => context.r,
      describe: (current) => `${current.r ?? 'sin r'}/${current.r2 ?? 'sin r2'}`,
      key: 'r',
      label: 'R',
      owns: ['r', 'r2'],
      steps: () => [
        { name: 'r', run: ask('r') },
        { name: 'r2', run: ask('r2'), skip: (current) => current.r === 'corto' },
      ],
    },
  ];

  return { options, seen };
}

const ALL: Context = { q: true, r: true };

interface PickCall {
  readonly answer?: Key[] | typeof BACK;
  readonly choices: ReadonlyArray<InteractiveChoice<Key>>;
  readonly selected: readonly Key[];
}

/** La seleccion multiple segun el guion: sin guion, Enter con lo marcado. */
function scriptedPick(picks: Array<Key[] | typeof BACK>) {
  const calls: PickCall[] = [];
  const pick: OptionalGroupDef<Parent, Key, Values, Context>['pick'] = async (_message, choices, selected) => {
    const answer = picks.shift() ?? [...selected];

    calls.push({ answer, choices, selected });

    return answer;
  };

  return { calls, pick };
}

function groupDef(
  options: ReadonlyArray<OptionalDef<Key, Values, Context>>,
  pick: OptionalGroupDef<Parent, Key, Values, Context>['pick'],
  extra: Partial<OptionalGroupDef<Parent, Key, Values, Context>> = {},
): OptionalGroupDef<Parent, Key, Values, Context> {
  return {
    context: (state) => state.context,
    message: '¿Agregamos algún opcional?',
    name: 'opcionales',
    options,
    pick,
    read: (state) => state.values,
    write: (values) => ({ values }),
    ...extra,
  };
}

function group(
  options: ReadonlyArray<OptionalDef<Key, Values, Context>>,
  pick: OptionalGroupDef<Parent, Key, Values, Context>['pick'],
  extra: Partial<OptionalGroupDef<Parent, Key, Values, Context>> = {},
): WizardStep<Parent> {
  return optionalGroup<Parent, Key, Values, Context>(groupDef(options, pick, extra));
}

/** Un paso despues del grupo que vuelve las veces que diga el guion, para entrar de nuevo al grupo. */
function after(backs: number): WizardStep<Parent> {
  let left = backs;

  return {
    name: 'despues',
    run: async () => {
      left -= 1;

      return left >= 0 ? BACK : {};
    },
  };
}

const INITIAL: Parent = { context: ALL, values: { p: 'p0', q: 'q0', r: 'r0', r2: 'r20', z: 'z0' } };

describe('optionalGroup', () => {
  it('sin marcar nada, todo queda como al inicio', async () => {
    const { options } = catalog();
    const { pick } = scriptedPick([[]]);

    expect(await runWizard([group(options, pick)], INITIAL)).toEqual(INITIAL);
  });

  it('pregunta solo lo marcado, en el orden del catalogo, y aplica solo los campos de cada opcional', async () => {
    const { options, seen } = catalog({ p: ['p1'], r: ['r1'], r2: ['r21'] });
    const { pick } = scriptedPick([['r', 'p']]);
    const result = await runWizard([group(options, pick)], INITIAL);

    expect(seen.map(([name]) => name)).toEqual(['p', 'r', 'r2']);
    // `z` lo escribe la pregunta de P pero no es suyo: no llega.
    expect(result?.values).toEqual({ p: 'p1', q: 'q0', r: 'r1', r2: 'r21', z: 'z0' });
  });

  it('Volver en la primera pregunta vuelve a la seleccion con lo marcado y lo respondido a la vista', async () => {
    const { options } = catalog({ p: ['p1', BACK, 'p1'], q: [BACK] });
    const { calls, pick } = scriptedPick([['p', 'q'], ['p']]);
    const result = await runWizard([group(options, pick)], INITIAL);

    expect(calls[1]?.selected).toEqual(['p', 'q']);
    // P esta completo: se describe con lo respondido. Q quedo a medias: como al inicio.
    expect(calls[1]?.choices.map((choice) => choice.description)).toEqual(['p1', 'q0', 'r0/r20']);
    expect(result?.values.p).toBe('p1');
  });

  it('desmarcar vuelve a `initial`, y lo respondido se ofrece de nuevo al volver a marcarlo (REV-65)', async () => {
    const { options, seen } = catalog({ p: ['p1', 'p1', 'p1'], q: ['q1', 'q1'] });
    // Marca P y Q y responde; vuelve y desmarca Q; vuelve y marca Q de nuevo.
    const { calls, pick } = scriptedPick([['p', 'q'], ['p'], ['p', 'q']]);
    const result = await runWizard([group(options, pick), after(2)], INITIAL);

    // Con Q desmarcado, Q se ve como al inicio.
    expect(calls[2]?.choices.map((choice) => choice.description)).toEqual(['p1', 'q0', 'r0/r20']);
    expect(seen).toEqual([
      ['p', undefined],
      ['q', undefined],
      ['p', 'p1'],
      ['p', 'p1'],
      ['q', 'q1'],
    ]);
    expect(result?.values).toMatchObject({ p: 'p1', q: 'q1' });
  });

  it('lo desmarcado no llega aunque se haya respondido', async () => {
    const { options } = catalog({ q: ['q1'] });
    const { pick } = scriptedPick([['q'], []]);

    expect((await runWizard([group(options, pick), after(1)], INITIAL))?.values).toEqual(INITIAL.values);
  });

  it('lo marcado y lo respondido sobreviven a volver desde el paso siguiente (REV-68)', async () => {
    const { options, seen } = catalog({ p: ['p1', 'p1'], r: ['corto', 'corto'] });
    const { calls, pick } = scriptedPick([['p', 'r']]);
    const result = await runWizard([group(options, pick), after(1)], INITIAL);

    expect(calls.map(({ selected }) => selected)).toEqual([[], ['p', 'r']]);
    expect(calls[1]?.choices.map((choice) => choice.description)).toEqual(['p1', 'q0', 'corto/r20']);
    expect(seen).toEqual([
      ['p', undefined],
      ['r', undefined],
      ['p', 'p1'],
      ['r', 'corto'],
    ]);
    expect(result?.values).toMatchObject({ p: 'p1', r: 'corto', r2: 'r20' });
  });

  it('Volver en la seleccion vuelve al paso anterior', async () => {
    const { options } = catalog();
    const { pick } = scriptedPick([BACK]);

    expect(await runWizard([group(options, pick)], INITIAL)).toBeUndefined();
  });

  it('lo marcado que deja de estar disponible se desmarca y sus campos quedan en `cleared`', async () => {
    const { options } = catalog({ q: ['q1'] });
    const contexts: Context[] = [ALL, { q: false, r: true }];
    // Marca Q y responde; desde el paso siguiente vuelve hasta el contexto, que cambia; Enter en la seleccion.
    const { calls, pick } = scriptedPick([['q'], BACK]);
    const steps: Array<WizardStep<Parent>> = [
      { name: 'contexto', run: async () => ({ context: contexts.shift() ?? ALL }) },
      group(options, pick),
      after(1),
    ];
    const result = await runWizard(steps, INITIAL);

    expect(calls.at(-1)?.selected).toEqual([]);
    expect(calls.at(-1)?.choices.map((choice) => choice.value)).toEqual(['p', 'r']);
    expect(result?.values).toEqual({ ...INITIAL.values, q: undefined });
  });

  it('`preselected` marca solo la primera vez', async () => {
    const { options } = catalog();
    const { calls, pick } = scriptedPick([[]]);

    await runWizard([group(options, pick, { preselected: () => ['q', 'r'] }), after(1)], INITIAL);

    expect(calls.map(({ selected }) => selected)).toEqual([['q', 'r'], []]);
  });

  describe('`resetWhen`: un opcional sigue a la parte del contexto de la que sale', () => {
    /**
     * Marca P y Q y responde; desde el paso siguiente vuelve hasta el contexto, que pasa de `x` a `second`; Enter en la
     * seleccion.
     */
    async function changeSource(second: string, preselected: readonly Key[] = []) {
      const { options, seen } = catalog({ p: ['p1', 'p1'], q: ['q1', 'q2'] });
      const withReset = options.map((option) =>
        option.key === 'q' ? { ...option, resetWhen: (context: Context) => context.source ?? '' } : option,
      );
      const contexts: Context[] = [
        { ...ALL, source: 'x' },
        { ...ALL, source: second },
      ];
      const { calls, pick } = scriptedPick([['p', 'q'], BACK]);
      const result = await runWizard(
        [
          { name: 'contexto', run: async () => ({ context: contexts.shift() ?? ALL }) },
          group(withReset, pick, { preselected: () => preselected }),
          after(1),
        ],
        INITIAL,
      );

      return { calls, result, seen };
    }

    it('si la clave cambia, solo ese opcional olvida su marca y sus respuestas', async () => {
      const { calls, result, seen } = await changeSource('y');

      expect(calls.at(-1)?.selected).toEqual(['p']);
      expect(seen).toEqual([
        ['p', undefined],
        ['q', undefined],
        ['p', 'p1'],
      ]);
      expect(result?.values).toMatchObject({ p: 'p1', q: 'q0' });
    });

    it('si la clave cambia y el opcional esta en `preselected`, vuelve a arrancar marcado y sin respuesta', async () => {
      const { calls, result, seen } = await changeSource('y', ['q']);

      expect(calls.map(({ selected }) => selected)).toEqual([['q'], ['p', 'q'], ['p', 'q']]);
      expect(seen.at(-1)).toEqual(['q', undefined]);
      expect(result?.values).toMatchObject({ p: 'p1', q: 'q2' });
    });

    it('con la misma clave, todo sigue como estaba', async () => {
      const { calls, seen } = await changeSource('x', ['q']);

      expect(calls.at(-1)?.selected).toEqual(['p', 'q']);
      expect(seen.at(-1)).toEqual(['q', 'q1']);
    });

    it('si la clave cambia, tambien se olvida el memo de sus preguntas', async () => {
      const memos: unknown[] = [];
      const { options } = catalog();
      const withReset = options.map((option) =>
        option.key === 'q'
          ? {
              ...option,
              resetWhen: (context: Context) => context.source ?? '',
              steps: (): Array<WizardStep<Values>> => [
                {
                  name: 'q',
                  run: async (_state, { memo }) => {
                    memos.push(memo.get());
                    memo.set('a medias');

                    return { q: 'q1' };
                  },
                },
              ],
            }
          : option,
      );
      const contexts: Context[] = [
        { ...ALL, source: 'x' },
        { ...ALL, source: 'y' },
      ];
      const { pick } = scriptedPick([['q'], BACK]);

      await runWizard(
        [
          { name: 'contexto', run: async () => ({ context: contexts.shift() ?? ALL }) },
          group(withReset, pick, { preselected: () => ['q'] }),
          after(1),
        ],
        INITIAL,
      );

      expect(memos).toEqual([undefined, undefined]);
    });

    it('volver sin confirmar no deshace lo olvidado: la clave nueva queda guardada', async () => {
      const { options } = catalog({ q: ['q1'] });
      const withReset = options.map((option) =>
        option.key === 'q' ? { ...option, resetWhen: (context: Context) => context.source ?? '' } : option,
      );
      const contexts: Context[] = [
        { ...ALL, source: 'x' },
        { ...ALL, source: 'y' },
        { ...ALL, source: 'x' },
      ];
      // Marca Q y responde; vuelve hasta el contexto (`y`); en la seleccion vuelve sin confirmar; de nuevo `x`.
      const { calls, pick } = scriptedPick([['q'], BACK, BACK]);

      await runWizard(
        [
          { name: 'contexto', run: async () => ({ context: contexts.shift() ?? ALL }) },
          group(withReset, pick),
          after(1),
        ],
        INITIAL,
      );

      // Con `y`, Q se olvido; al volver a `x` sigue olvidado (no queda marcado sin respuesta).
      expect(calls.map(({ selected }) => selected)).toEqual([[], ['q'], [], []]);
    });
  });

  it('si cambia algo de lo que depende el grupo, olvida lo marcado y lo respondido', async () => {
    const { options, seen } = catalog({ p: ['p1'] });
    const { calls, pick } = scriptedPick([['p'], BACK]);
    const values: Array<Context> = [ALL, { q: true, r: false }];
    const steps: Array<WizardStep<Parent>> = [
      { name: 'contexto', run: async () => ({ context: values.shift() ?? ALL }) },
      group(options, pick, { dependsOn: ['contexto'] }),
    ];
    let backs = 1;

    await runWizard(
      [
        ...steps,
        {
          name: 'fin',
          run: async () => {
            backs -= 1;

            return backs >= 0 ? BACK : {};
          },
        },
      ],
      INITIAL,
    );

    expect(calls.map(({ selected }) => selected)).toEqual([[], ['p'], []]);
    expect(seen).toEqual([['p', undefined]]);
  });
});

describe('composeOptionals (propiedades)', () => {
  const { options } = catalog();
  const text = fc.constantFrom('a', 'b', 'corto', undefined);
  const values = fc.record({ p: text, q: text, r: text, r2: text, z: text }) as fc.Arbitrary<Values>;
  const context = fc.record({ q: fc.boolean(), r: fc.boolean() });
  const marked = fc.subarray<Key>(['p', 'q', 'r']);
  const answers = fc
    .record(
      {
        p: fc.record({ p: text, z: text }),
        q: fc.record({ q: text }),
        r: fc.record({ r: text }),
        r2: fc.record({ r2: text }),
      },
      { requiredKeys: [] },
    )
    .map((record) => new Map(Object.entries(record)) as WizardAnswers<Values>);
  const OWNS: Record<Key, Array<keyof Values>> = { p: ['p'], q: ['q'], r: ['r', 'r2'] };
  const owned = (value: Values, key: Key) => Object.fromEntries(OWNS[key].map((field) => [field, value[field]]));
  const PARAMETERS = { numRuns: 500, seed: 20261120 };

  it('es idempotente: componer sobre lo compuesto da lo mismo', async () => {
    await fc.assert(
      fc.property(values, marked, context, answers, (initial, keys, ctx, recorded) => {
        const once = composeOptionals(initial, keys, options, ctx, recorded);

        expect(composeOptionals(once, keys, options, ctx, recorded)).toEqual(once);
      }),
      PARAMETERS,
    );
  });

  it('lo desmarcado y disponible queda como en `initial`, y lo que no es de nadie no cambia', async () => {
    await fc.assert(
      fc.property(values, marked, context, answers, (initial, keys, ctx, recorded) => {
        const result = composeOptionals(initial, keys, options, ctx, recorded);

        for (const option of options) {
          if (option.available(ctx) && !keys.includes(option.key)) {
            expect(owned(result, option.key)).toEqual(owned(initial, option.key));
          }
        }

        expect(result.z).toBe(initial.z);
      }),
      PARAMETERS,
    );
  });

  it('lo no disponible queda en `cleared` (por defecto, como en `initial`), este marcado o no', async () => {
    await fc.assert(
      fc.property(values, marked, context, answers, (initial, keys, ctx, recorded) => {
        const result = composeOptionals(initial, keys, options, ctx, recorded);

        if (!ctx.q) {
          expect(result.q).toBeUndefined();
        }

        if (!ctx.r) {
          expect(owned(result, 'r')).toEqual(owned(initial, 'r'));
        }
      }),
      PARAMETERS,
    );
  });

  it('lo marcado, disponible y completo toma sus respuestas; a medias queda como en `initial`', async () => {
    await fc.assert(
      fc.property(values, marked, context, answers, (initial, keys, ctx, recorded) => {
        const result = composeOptionals(initial, keys, options, ctx, recorded);

        if (keys.includes('p') && recorded.has('p')) {
          expect(result.p).toBe(recorded.get('p')?.p);
        }

        if (keys.includes('r') && ctx.r) {
          const r = recorded.get('r');
          const complete = r !== undefined && (r.r === 'corto' || recorded.has('r2'));

          expect(owned(result, 'r')).toEqual(
            complete ? { r: r.r, r2: r.r === 'corto' ? initial.r2 : recorded.get('r2')?.r2 } : owned(initial, 'r'),
          );
        }
      }),
      PARAMETERS,
    );
  });
});

describe('optionalGroup con un asistente al azar (propiedades)', () => {
  const pickArbitrary = fc.oneof(fc.constant(BACK), fc.subarray<Key>(['p', 'q', 'r']));
  const answerArbitrary = fc.oneof(fc.constant(BACK), fc.constantFrom('a', 'b', 'corto'));
  const scriptArbitrary = fc.record({
    contexts: fc.array(fc.oneof(fc.constant(BACK), fc.record({ q: fc.boolean(), r: fc.boolean() })), {
      maxLength: 4,
    }),
    ends: fc.array(fc.boolean(), { maxLength: 4 }),
    p: fc.array(answerArbitrary, { maxLength: 4 }),
    picks: fc.array(pickArbitrary, { maxLength: 6 }),
    q: fc.array(answerArbitrary, { maxLength: 4 }),
    r: fc.array(answerArbitrary, { maxLength: 4 }),
    r2: fc.array(answerArbitrary, { maxLength: 4 }),
  });

  it('el resultado es `composeOptionals` de lo marcado, y lo respondido se ofrece de nuevo mientras no cambie', async () => {
    await fc.assert(
      fc.property(scriptArbitrary, async (script) => {
        const { options, seen } = catalog({ p: [...script.p], q: [...script.q], r: [...script.r], r2: [...script.r2] });
        const picks: Array<Key[] | Back> = [...script.picks];
        const { calls, pick } = scriptedPick(picks);
        const contexts = [...script.contexts];
        const ends = [...script.ends];
        const memos = new Map<string, unknown>();
        const steps: Array<WizardStep<Parent>> = [
          {
            name: 'contexto',
            run: async (state) => {
              const next = contexts.shift();

              // Volver desde el primer paso sale: se reemplaza por seguir, para llegar al grupo.
              return next === undefined || next === BACK ? { context: state.context } : { context: next };
            },
          },
          group(options, pick),
          { name: 'fin', run: async () => (ends.shift() ? BACK : {}) },
        ];
        const result = await runWizard(steps, INITIAL, new Map(), { memos });

        if (!result) {
          return;
        }

        // Cada pregunta recibe lo ultimo que respondio: nada en el catalogo depende de otra cosa.
        const last = new Map<string, string>();
        const answered = { p: [...script.p], q: [...script.q], r: [...script.r], r2: [...script.r2] };

        for (const [name, previous] of seen) {
          expect(previous).toBe(last.get(name));

          const answer = answered[name as keyof typeof answered].shift() ?? 'v';

          if (answer !== BACK) {
            last.set(name, answer);
          }
        }

        // Oraculo armado aca, sin `composeOptionals`: lo elegido en la ultima seleccion confirmada, con las ultimas
        // respuestas; lo demas como al inicio; Q no disponible, vacio.
        const chosen = calls.findLast((call) => call.answer !== BACK)?.answer as Key[];
        const { context } = result;
        const expected: Values = {
          ...INITIAL.values,
          ...(chosen.includes('p') ? { p: last.get('p') } : {}),
          ...(chosen.includes('q') && context.q ? { q: last.get('q') } : {}),
          ...(context.q ? {} : { q: undefined }),
          ...(chosen.includes('r') && context.r
            ? { r: last.get('r'), r2: last.get('r') === 'corto' ? INITIAL.values.r2 : last.get('r2') }
            : {}),
        };

        expect(result.values).toEqual(expected);
      }),
      { numRuns: 300, seed: 20261123 },
    );
  });
});

describe('optionalGroup y finalize (NAV-5)', () => {
  /** El catalogo con cada pregunta como dueña de su campo, para que el grupo retome en ella. */
  function owned(script: Record<string, Script>) {
    const { options, seen } = catalog(script);

    return {
      options: options.map((option) => ({
        ...option,
        steps: (context: Context) =>
          option.steps(context).map((step) => ({ ...step, writes: [step.name] as readonly string[] })),
      })),
      seen,
    };
  }

  it('escribe los campos de lo marcado: si `finalize` falla en uno, retoma en su pregunta sin pasar por la seleccion', async () => {
    const { options, seen } = owned({ p: ['p1'], r: ['r1'], r2: ['malo', 'bien'] });
    const { calls, pick } = scriptedPick([['p', 'r']]);
    const result = await runWizard([group(options, pick)], INITIAL, new Map(), {
      finalize: (state) => (state.values.r2 === 'malo' ? { field: ['r2'], message: 'r2 está mal' } : undefined),
    });

    expect(calls).toHaveLength(1);
    expect(seen).toEqual([
      ['p', undefined],
      ['r', undefined],
      ['r2', undefined],
      ['r2', 'malo'],
    ]);
    expect(result?.values).toMatchObject({ p: 'p1', r: 'r1', r2: 'bien' });
  });

  it('lo desmarcado no es suyo: `finalize` sobre un campo de lo desmarcado no vuelve al grupo', async () => {
    const { options, seen } = owned({ p: ['p1'] });
    const { calls, pick } = scriptedPick([['p']]);
    const result = await runWizard([group(options, pick)], INITIAL, new Map(), {
      finalize: (state) => (state.values.q === 'q0' ? { field: 'q', message: 'q' } : undefined),
    });

    expect(calls).toHaveLength(1);
    expect(seen).toEqual([['p', undefined]]);
    expect(result?.values.q).toBe('q0');
  });

  it('Volver desde la pregunta retomada pregunta la anterior; desde la primera, vuelve a la seleccion', async () => {
    const { options, seen } = owned({ p: ['p1', BACK], r: ['r1', BACK], r2: ['malo', BACK] });
    const { calls, pick } = scriptedPick([['p', 'r'], ['p']]);
    const result = await runWizard([group(options, pick)], INITIAL, new Map(), {
      finalize: (state) => (state.values.r2 === 'malo' ? { field: 'r2', message: 'r2 está mal' } : undefined),
    });

    // Retoma en r2 (Volver), r (Volver), p (Volver): la seleccion, se desmarca R y P se responde de nuevo.
    expect(seen.map(([name]) => name)).toEqual(['p', 'r', 'r2', 'r2', 'r', 'p', 'p']);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.selected).toEqual(['p', 'r']);
    expect(result?.values).toMatchObject({ p: 'v', r: 'r0', r2: 'r20' });
  });

  it('lo que marcó la corrección de `finalize` sigue marcado y con su respuesta al volver desde el paso siguiente', async () => {
    const { options, seen } = owned({ q: ['q1', 'q1'] });
    // Q arranca marcado y se desmarca; `finalize` pide corregirlo (lo marca y lo pregunta). En "¿Emitimos?", Esc
    // vuelve al paso siguiente al grupo, y de ahí, al grupo.
    const { calls, pick } = scriptedPick([[]]);
    const confirms: Array<typeof BACK | undefined> = [BACK];
    let laterCalls = 0;
    const later: WizardStep<Parent> = {
      name: 'despues',
      run: async () => {
        laterCalls += 1;

        return laterCalls === 2 ? BACK : {};
      },
    };
    let failures = 0;
    const result = await runWizard([group(options, pick, { preselected: () => ['q'] }), later], INITIAL, new Map(), {
      confirm: async () => confirms.shift(),
      finalize: (state) =>
        state.values.q === 'q0' && failures++ === 0 ? { field: 'q', message: 'q está mal' } : undefined,
    });

    expect(calls.at(-1)?.selected).toEqual(['q']);
    expect(calls.at(-1)?.choices.map((choice) => choice.description)).toEqual(['p0', 'q1', 'r0/r20']);
    // Q se pregunta de nuevo desde lo corregido.
    expect(seen).toEqual([
      ['q', undefined],
      ['q', 'q1'],
    ]);
    expect(result?.values.q).toBe('q1');
  });
});

/*
 * TUI-29 PR 2a: al editar desde "¿Emitimos?", el grupo y sus pasos obligatorios pasan sin preguntar y se recomponen
 * sobre el estado nuevo (`reapply`), en vez de pisar con su copia vieja lo que cambio un paso anterior en sus valores.
 */
describe('optionalGroup y requiredOptional al editar (TUI-29 PR 2a)', () => {
  /** Un dato editable antes del grupo que escribe `z` en los valores del grupo: no es de ningun opcional. */
  function zeta(answers: string[]): WizardStep<Parent> {
    return {
      edit: { describe: (state) => String(state.values.z), id: 'zeta', label: 'Z' },
      name: 'zeta',
      run: async (state) => ({ values: { ...state.values, z: answers.shift() ?? 'z?' } }),
    };
  }

  /** El contexto como dato editable, segun el guion. */
  function contextStep(contexts: Context[]): WizardStep<Parent> {
    return {
      edit: { describe: () => 'contexto', id: 'contexto', label: 'Contexto' },
      name: 'contexto',
      run: async (state) => ({ context: contexts.shift() ?? state.context }),
    };
  }

  /** "¿Emitimos?" que edita esos datos una vez y despues confirma. */
  function editOnce(...ids: string[]) {
    const results: WizardConfirmResult[] = [{ edit: ids }];

    return async () => results.shift();
  }

  const markedIn = (memos: Map<string, unknown>) =>
    stepMemo(memos, 'opcionales').get<OptionalGroupMemo<Key, Values>>()?.marked;

  it('criterio 6: el grupo que pasa sin preguntar conserva su opcional y toma el campo que cambio un paso anterior', async () => {
    const { options, seen } = catalog({ p: ['p1'] });
    const { calls, pick } = scriptedPick([['p']]);
    const memos = new Map<string, unknown>();

    const result = await runWizard([zeta(['z1', 'z2']), group(options, pick)], INITIAL, new Map(), {
      confirm: editOnce('zeta'),
      memos,
    });

    expect(calls).toHaveLength(1);
    expect(seen).toEqual([['p', undefined]]);
    expect(result?.values).toEqual({ ...INITIAL.values, p: 'p1', z: 'z2' });
    expect(markedIn(memos)).toEqual(['p']);
  });

  it('criterio 6: si con el contexto nuevo un opcional marcado deja de estar disponible, se limpia (`cleared`) y se desmarca', async () => {
    const { options } = catalog({ p: ['p1'], q: ['q1'] });
    const { calls, pick } = scriptedPick([['p', 'q']]);
    const memos = new Map<string, unknown>();

    const result = await runWizard(
      [contextStep([ALL, { q: false, r: true }]), group(options, pick)],
      INITIAL,
      new Map(),
      { confirm: editOnce('contexto'), memos },
    );

    expect(calls).toHaveLength(1);
    expect(result?.values).toEqual({ ...INITIAL.values, p: 'p1', q: undefined });
    expect(markedIn(memos)).toEqual(['p']);
  });

  it('criterio 6: si cambia la clave de `resetWhen` de un opcional marcado, solo ese olvida su marca y su respuesta', async () => {
    const { options } = catalog({ p: ['p1'], q: ['q1'] });
    const withReset = options.map((option) =>
      option.key === 'q' ? { ...option, resetWhen: (context: Context) => context.source ?? '' } : option,
    );
    const { calls, pick } = scriptedPick([['p', 'q']]);
    const memos = new Map<string, unknown>();

    const result = await runWizard(
      [
        contextStep([
          { ...ALL, source: 'x' },
          { ...ALL, source: 'y' },
        ]),
        group(withReset, pick),
      ],
      INITIAL,
      new Map(),
      { confirm: editOnce('contexto'), memos },
    );

    expect(calls).toHaveLength(1);
    expect(result?.values).toEqual({ ...INITIAL.values, p: 'p1' });
    expect(markedIn(memos)).toEqual(['p']);
  });

  it('criterio 7: `requiredOptional` que pasa sin preguntar conserva solo sus `owns` y toma el resto de los valores actuales', async () => {
    const { options, seen } = catalog({ r: ['r1'], r2: ['r21'] });
    const withRequired = options.map((option) =>
      option.key === 'r'
        ? { ...option, required: (context: Context) => (context.mustR ? { reason: 'R es obligatorio' } : undefined) }
        : option,
    );
    const { pick } = scriptedPick([[]]);
    const def = groupDef(withRequired, pick);
    const spied: Values[] = [];
    const steps: Array<WizardStep<Parent>> = [
      zeta(['z1', 'z2']),
      ...requiredOptional(def, { key: 'r', name: 'oblig', notice: () => {}, questions: ['r', 'r2'] }),
      // Mira los valores entre los pasos obligatorios y el grupo, sin preguntar nada.
      {
        name: 'espia',
        run: async () => ({}),
        skip: (state) => {
          spied.push(state.values);

          return true;
        },
      },
      optionalGroup(def),
    ];

    const result = await runWizard(steps, { ...INITIAL, context: { ...ALL, mustR: true } }, new Map(), {
      confirm: editOnce('zeta'),
    });

    expect(seen.map(([name]) => name)).toEqual(['r', 'r2']);
    expect(spied.at(-1)).toEqual({ ...INITIAL.values, r: 'r1', r2: 'r21', z: 'z2' });
    expect(result?.values).toEqual({ ...INITIAL.values, r: 'r1', r2: 'r21', z: 'z2' });
  });

  it('el grupo reaplicado no suma lo que marco un `requiredOptional` posterior: misma respuesta y el obligatorio sigue', async () => {
    const { options } = catalog({ r: ['r1'], r2: ['r21'] });
    const withRequired = options.map((option) =>
      option.key === 'r'
        ? { ...option, required: (context: Context) => (context.mustR ? { reason: 'R es obligatorio' } : undefined) }
        : option,
    );
    const def = groupDef(withRequired, scriptedPick([['p']]).pick);
    const answers: WizardAnswers<Parent> = new Map();
    // Despues del grupo, como `cf-final:*`: comparte su memo y, al completarse, marca R.
    const required = requiredOptional(def, {
      answered: (values) => values.r2 !== undefined,
      key: 'r',
      name: 'final',
      notice: () => {},
      questions: ['r', 'r2'],
    }).map((step) => ({ ...step, edit: { describe: () => 'R', id: 'r', label: 'R' } }));
    const contexts: WizardConfirmContext[] = [];
    const results: WizardConfirmResult[] = [{ edit: ['zeta'] }];
    let groupBefore: unknown;

    const result = await runWizard(
      [zeta(['z1', 'z1']), optionalGroup(def), ...required],
      { context: { ...ALL, mustR: true }, values: { ...INITIAL.values, r: undefined, r2: undefined } },
      answers,
      {
        confirm: async (_state, context) => {
          contexts.push(context);
          groupBefore ??= structuredClone(answers.get('opcionales'));

          return results.shift();
        },
      },
    );

    expect(contexts).toHaveLength(2);
    expect(answers.get('opcionales')).toEqual(groupBefore);
    expect(contexts[1]?.editable.map(({ id }) => id)).toEqual(['zeta', 'r']);
    expect(result?.values).toEqual({ ...INITIAL.values, p: 'v', r: 'r1', r2: 'r21', z: 'z1' });
  });

  /** R obligatorio con `mustR`, y el `requiredOptional` de R para despues del grupo (como `cf-final:*`). */
  function requiredR(options: ReadonlyArray<OptionalDef<Key, Values, Context>>, picks: Array<Key[] | typeof BACK>) {
    const withRequired = options.map((option) =>
      option.key === 'r'
        ? { ...option, required: (context: Context) => (context.mustR ? { reason: 'R es obligatorio' } : undefined) }
        : option,
    );
    const def = groupDef(withRequired, scriptedPick(picks).pick);
    const required = requiredOptional(def, {
      answered: (values) => values.r2 !== undefined,
      key: 'r',
      name: 'final',
      notice: () => {},
      questions: ['r', 'r2'],
    });

    return { def, required };
  }

  const START: Parent = {
    context: { ...ALL, mustR: true },
    values: { ...INITIAL.values, r: undefined, r2: undefined },
  };

  it('describeOptionalGroup no lista lo que marco un `requiredOptional` posterior: solo lo que aplico el grupo', async () => {
    const { options } = catalog({ r: ['r1'], r2: ['r21'] });
    const { def, required } = requiredR(options, [['p']]);
    const memos = new Map<string, unknown>();

    const result = await runWizard([zeta(['z1']), optionalGroup(def), ...required], START, new Map(), { memos });

    // R quedo marcado (lo completo el obligatorio), pero el grupo no lo aplico.
    expect(markedIn(memos)).toEqual(['p', 'r']);
    expect(result && describeOptionalGroup(def, result, stepMemo(memos, 'opcionales'))).toEqual([
      { label: 'P', value: 'v' },
    ]);
  });

  it('sin nada para ofrecer, `auto` compone con lo marcado, tambien lo que marco un `requiredOptional` posterior', async () => {
    // Solo R, que es obligatorio: el grupo no ofrece nada y pasa con `auto`.
    const { options } = catalog({ r: ['r1', BACK], r2: ['r21', BACK] });
    const { def, required } = requiredR(
      options.filter((option) => option.key === 'r'),
      [],
    );
    const spied: Values[] = [];
    const spy: WizardStep<Parent> = {
      name: 'espia',
      run: async () => ({}),
      skip: (state) => {
        spied.push(state.values);

        return true;
      },
    };
    const results: WizardConfirmResult[] = [BACK];

    // Responde, vuelve desde "¿Emitimos?" hasta antes del grupo y sigue: el grupo vuelve a pasar con `auto`.
    await runWizard([zeta(['z1', 'z1']), optionalGroup(def), spy, ...required], START, new Map(), {
      confirm: async () => results.shift(),
    });

    expect(spied[0]).toEqual({ ...START.values, z: 'z1' });
    expect(spied.at(-1)).toEqual({ ...START.values, r: 'r1', r2: 'r21', z: 'z1' });
  });
});

/**
 * La descripcion del grupo para "¿Qué datos cambiamos?" (TUI-29 PR 2a): datos (`label` y `value` por opcional), no
 * texto; el texto lo arma `cli`.
 */
describe('describeOptionalGroup (TUI-29 PR 2a)', () => {
  const { options } = catalog();
  const def = groupDef(options, scriptedPick([]).pick);
  const memoWith = (marked: readonly Key[]) =>
    stepMemo(
      new Map<string, OptionalGroupMemo<Key, Values>>([
        [
          'opcionales',
          {
            answers: new Map<string, Partial<Values>>([
              ['p', { p: 'p1' }],
              ['q', { q: 'q1' }],
              ['r', { r: 'corto' }],
            ]),
            marked,
            memos: new Map(),
          },
        ],
      ]),
      'opcionales',
    );

  it('criterio 8: describe lo marcado y disponible, en el orden del catalogo y sobre el valor compuesto', () => {
    // Q esta marcado pero no disponible; R se compone con el `r2` de los valores (con "corto" no se pregunta).
    const state: Parent = { context: { q: false, r: true }, values: INITIAL.values };

    expect(describeOptionalGroup(def, state, memoWith(['r', 'q', 'p']))).toEqual([
      { label: 'P', value: 'p1' },
      { label: 'R', value: 'corto/r20' },
    ]);
  });

  it('no describe un opcional marcado pero a medias: no entra en el valor compuesto', () => {
    const memo = stepMemo(
      new Map<string, OptionalGroupMemo<Key, Values>>([
        [
          'opcionales',
          {
            answers: new Map<string, Partial<Values>>([
              ['p', { p: 'p1' }],
              ['r', { r: 'largo' }],
            ]),
            marked: ['p', 'r'],
            memos: new Map(),
          },
        ],
      ]),
      'opcionales',
    );

    expect(describeOptionalGroup(def, INITIAL, memo)).toEqual([{ label: 'P', value: 'p1' }]);
  });

  it('no describe lo obligatorio en el contexto actual: lo muestra su `requiredOptional` (TUI-29 PR 2b)', () => {
    const withRequiredR = groupDef(
      options.map((option) =>
        option.key === 'r'
          ? { ...option, required: (context: Context) => (context.mustR ? { reason: 'R es obligatorio' } : undefined) }
          : option,
      ),
      scriptedPick([]).pick,
    );
    const state: Parent = { context: { ...ALL, mustR: true }, values: INITIAL.values };

    expect(describeOptionalGroup(withRequiredR, state, memoWith(['r', 'p']))).toEqual([{ label: 'P', value: 'p1' }]);
  });

  it('criterio 8: sin nada marcado, o sin memo, no describe nada', () => {
    expect(describeOptionalGroup(def, INITIAL, memoWith([]))).toEqual([]);
    expect(describeOptionalGroup(def, INITIAL, stepMemo(new Map(), 'opcionales'))).toEqual([]);
  });
});
