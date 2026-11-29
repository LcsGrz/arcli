import type { WizardStep } from '../wizard';

/**
 * Donde un paso compartido lee y escribe su dato en el estado de un flujo: el monto puede estar en `totalAmount`, en
 * `amount` o en `copy.amount`, y la moneda en `advanced` o en la raiz. `set` devuelve lo que cambia del estado (la
 * respuesta del paso), con el estado de antes para completar un objeto anidado.
 */
export interface Lens<S, V> {
  readonly get: (state: S) => V | undefined;
  readonly set: (value: V | undefined, state: S) => Partial<S>;
}

/** Un campo de la raiz del estado. */
export function fieldLens<S, K extends keyof S & string>(key: K): Lens<S, NonNullable<S[K]>> {
  return {
    get: (state) => (state[key] ?? undefined) as NonNullable<S[K]> | undefined,
    set: (value) => ({ [key]: value }) as unknown as Partial<S>,
  };
}

/**
 * Un campo de un objeto del estado (`advanced.serviceStartDate`, `copy.amount`): escribe el objeto entero, con lo que
 * tenia. `parent` da el objeto, o el de arranque si todavia no hay.
 */
export function nestedLens<S, P extends keyof S & string, K extends keyof NonNullable<S[P]> & string>(
  key: P,
  field: K,
  parent: (state: S) => NonNullable<S[P]> = (state) => (state[key] ?? {}) as NonNullable<S[P]>,
): Lens<S, NonNullable<NonNullable<S[P]>[K]>> {
  return {
    get: (state) => (state[key]?.[field] ?? undefined) as NonNullable<NonNullable<S[P]>[K]> | undefined,
    set: (value, state) => ({ [key]: { ...parent(state), [field]: value } }) as unknown as Partial<S>,
  };
}

/**
 * El `reapply` de un paso con lente (TUI-29): al pasar sin preguntar, toma su valor de la respuesta guardada y lo
 * escribe sobre el estado actual. Con `nestedLens`, el objeto lleva lo que tiene ahora (lo que cambio otro paso) y el
 * campo del paso; si la respuesta guardada tiene el objeto sin el campo, lo escribe vacio. Sirve para un paso cuya
 * respuesta es el lente mas campos de la raiz (el monto con `amountCurrency`): esos se conservan tal cual. Si la
 * respuesta lleva otro objeto anidado entero (el monto de Repetir con `advanced`), ese paso necesita su propio `reapply`.
 *
 * @internal Hasta que lo usen los pasos del asistente (TUI-29 PR 2b), solo lo usan los tests.
 */
export function reapplyLens<S, V>(lens: Lens<S, V>): NonNullable<WizardStep<S>['reapply']> {
  return (state, previous) => ({ ...previous, ...lens.set(lens.get({ ...state, ...previous }), state) });
}
