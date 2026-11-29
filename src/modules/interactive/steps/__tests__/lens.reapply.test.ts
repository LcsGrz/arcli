import { describe, expect, it } from 'vitest';

import type { StepMemo } from '../../wizard';
import { fieldLens, type Lens, nestedLens, reapplyLens } from '../lens';

/*
 * TUI-29 PR 2a: `reapplyLens(lens)` da el `reapply` de un paso con lente: al pasar sin preguntar (editar o `resume`),
 * toma su valor de la respuesta vieja y lo escribe sobre el estado actual.
 */

interface State {
  readonly amount?: number;
  readonly amountCurrency?: string;
  readonly copy?: { readonly amount?: number; readonly items?: readonly string[] };
}

const MEMO: StepMemo = { get: () => undefined, set: () => undefined };

const reapplyOf = <V>(lens: Lens<State, V>) => reapplyLens(lens);

describe('reapplyLens (TUI-29 PR 2a)', () => {
  it('criterio 9: con un campo de la raiz, escribe el valor de la respuesta vieja', () => {
    const reapply = reapplyOf(fieldLens<State, 'amount'>('amount'));

    expect(reapply({ amount: 30, copy: { items: ['a'] } }, { amount: 10 }, MEMO)).toEqual({ amount: 10 });
  });

  it('criterio 9: con un campo anidado, el objeto tiene el campo de la respuesta vieja y el resto del estado actual', () => {
    const reapply = reapplyOf(nestedLens<State, 'copy', 'amount'>('copy', 'amount'));

    expect(reapply({ copy: { amount: 5, items: ['nuevo'] } }, { copy: { amount: 7, items: ['viejo'] } }, MEMO)).toEqual(
      { copy: { amount: 7, items: ['nuevo'] } },
    );
  });

  it('conserva los campos de la raiz que la respuesta lleva ademas del lente', () => {
    const root = reapplyOf(fieldLens<State, 'amount'>('amount'));
    const nested = reapplyOf(nestedLens<State, 'copy', 'amount'>('copy', 'amount'));

    expect(root({ amount: 30 }, { amount: 10, amountCurrency: 'PES' }, MEMO)).toEqual({
      amount: 10,
      amountCurrency: 'PES',
    });
    expect(
      nested(
        { copy: { amount: 5, items: ['nuevo'] } },
        { amountCurrency: 'PES', copy: { amount: 7, items: ['viejo'] } },
        MEMO,
      ),
    ).toEqual({ amountCurrency: 'PES', copy: { amount: 7, items: ['nuevo'] } });
  });

  it('con un campo anidado que la respuesta no tiene, lo escribe vacio: no toma el del estado actual', () => {
    const reapply = reapplyOf(nestedLens<State, 'copy', 'amount'>('copy', 'amount'));

    expect(reapply({ copy: { amount: 5, items: ['nuevo'] } }, { copy: { items: ['viejo'] } }, MEMO)).toStrictEqual({
      copy: { amount: undefined, items: ['nuevo'] },
    });
  });
});
