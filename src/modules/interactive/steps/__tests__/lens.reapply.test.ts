import { describe, expect, it } from 'vitest';

import type { StepMemo } from '../../wizard';
import * as lensModule from '../lens';
import { fieldLens, type Lens, nestedLens } from '../lens';

/*
 * TUI-29 PR 2a: `reapplyLens(lens)` da el `reapply` de un paso con lente: al pasar sin preguntar (editar o `resume`),
 * toma su valor de la respuesta vieja y lo escribe sobre el estado actual. Firma asumida del plan:
 * `reapplyLens(lens) => (state, previous, memo) => Partial<S>`. Se toma del modulo sin importarla por nombre para que
 * compile antes de existir.
 */

interface State {
  readonly amount?: number;
  readonly copy?: { readonly amount?: number; readonly items?: readonly string[] };
}

type Reapply = (state: State, previous: Partial<State>, memo: StepMemo) => Partial<State>;

const MEMO: StepMemo = { get: () => undefined, set: () => undefined };

function reapplyOf<V>(lens: Lens<State, V>): Reapply | undefined {
  const reapplyLens = (lensModule as Record<string, unknown>).reapplyLens as
    (<T>(lens: Lens<State, T>) => Reapply) | undefined;

  expect(reapplyLens, 'lens no exporta reapplyLens').toBeTypeOf('function');

  return reapplyLens?.(lens);
}

describe('reapplyLens (TUI-29 PR 2a)', () => {
  // Tests primero (TUI-29): pasa a it() al implementarlo.
  it.fails('criterio 9: con un campo de la raiz, escribe el valor de la respuesta vieja', () => {
    const reapply = reapplyOf(fieldLens<State, 'amount'>('amount'));

    expect(reapply?.({ amount: 30, copy: { items: ['a'] } }, { amount: 10 }, MEMO)).toEqual({ amount: 10 });
  });

  // Tests primero (TUI-29): pasa a it() al implementarlo.
  it.fails(
    'criterio 9: con un campo anidado, el objeto tiene el campo de la respuesta vieja y el resto del estado actual',
    () => {
      const reapply = reapplyOf(nestedLens<State, 'copy', 'amount'>('copy', 'amount'));

      expect(
        reapply?.({ copy: { amount: 5, items: ['nuevo'] } }, { copy: { amount: 7, items: ['viejo'] } }, MEMO),
      ).toEqual({ copy: { amount: 7, items: ['nuevo'] } });
    },
  );
});
