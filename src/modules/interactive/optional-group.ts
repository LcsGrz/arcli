import { isDeepStrictEqual } from 'node:util';

import type { InteractiveChoice } from './choices';
import {
  assertCatalog,
  composeGroup,
  composeOptionals,
  emptyMemo,
  forgetChanged,
  isRequired,
  keepAvailable,
  type OptionalDef,
  type OptionalGroupMemo,
  pickOwned,
  replay,
} from './optional-compose';
import {
  BACK,
  type Back,
  dependentsOf,
  NOT_ASKED,
  runWizard,
  type StepMemo,
  stepMemo,
  type WizardDependency,
  type WizardStep,
} from './wizard';

export type { OptionalDef } from './optional-compose';

export interface OptionalGroupDef<S, K extends string, O, C> {
  /** Nombre del paso en el asistente de afuera. */
  readonly name: string;
  /** La pregunta de la seleccion, que recibe `pick`. */
  readonly message: string;
  /** Los valores de los opcionales antes del grupo: de ahi arranca cada respuesta y a eso vuelve lo desmarcado. */
  readonly read: (state: S) => O;
  /** Con el estado de antes: lo que un opcional escribe fuera de los valores del grupo (el total, con varias alicuotas) se resuelve ahi. */
  readonly write: (value: O, state: S) => Partial<S>;
  readonly context: (state: S) => C;
  readonly options: ReadonlyArray<OptionalDef<K, O, C>>;
  /** Lo que arranca marcado mientras no se confirmo ninguna seleccion. */
  readonly preselected?: (context: C) => readonly K[];
  readonly dependsOn?: readonly WizardDependency[];
  /**
   * El contexto de las preguntas de lo marcado (`marked`), si cambia con lo marcado: por ejemplo, el exento respondido
   * antes solo cuenta si sigue marcado.
   */
  readonly stepContext?: (context: C, marked: readonly K[]) => C;
  /** La seleccion multiple: la inyecta `cli` (`chooseManyStep`). */
  readonly pick: (
    message: string,
    choices: ReadonlyArray<InteractiveChoice<K>>,
    selected: readonly K[],
  ) => Promise<Back | K[]>;
}

/**
 * El grupo recompuesto sobre `state` con lo que recuerda `memo`, sin preguntar: lo que cambio de contexto olvidado
 * (`forgetChanged`), lo marcado que sigue disponible (con `applied`, lo de su ultimo resultado) y `composeOptionals`
 * desde los valores actuales. No guarda nada: devuelve el memo refrescado para quien lo tenga que guardar.
 */
function recompose<S, K extends string, O, C>(
  def: OptionalGroupDef<S, K, O, C>,
  state: S,
  memo: StepMemo,
  from: 'applied' | 'marked',
): { readonly applied: K[]; readonly context: C; readonly memo: OptionalGroupMemo<K, O>; readonly value: O } {
  const context = def.context(state);
  const remembered = forgetChanged(
    def.options,
    memo.get<OptionalGroupMemo<K, O>>() ?? emptyMemo<K, O>(),
    context,
    def.preselected?.(context) ?? [],
  );
  const used = keepAvailable(
    def.options,
    from === 'applied' ? (remembered.applied ?? remembered.marked) : remembered.marked,
    context,
  );
  const { applied, value } = composeGroup(def.read(state), used, def.options, context, remembered.answers);
  const marked = keepAvailable(def.options, remembered.marked, context);

  return { applied, context, memo: { ...remembered, applied: used, marked }, value };
}

/**
 * Lo marcado y disponible del grupo, en el orden del catalogo, con la descripcion de cada opcional (`describe`) sobre el
 * valor compuesto: para mostrar el grupo como dato editable de "¿Qué datos cambiamos?" (TUI-29). Solo lo que entra en
 * el valor (lo a medias no) y con lo marcado de su ultimo resultado, como `reapply`, sin lo obligatorio en el contexto
 * actual (lo pide `requiredOptional`, que es su propio dato editable). Vacio sin nada marcado o sin memo.
 * Devuelve datos: el texto lo arma quien lo muestra.
 */
export function describeOptionalGroup<S, K extends string, O, C>(
  def: OptionalGroupDef<S, K, O, C>,
  state: S,
  memo: StepMemo,
): ReadonlyArray<{ readonly label: string; readonly value: string }> {
  const { applied, context, value } = recompose(def, state, memo, 'applied');

  // Lo obligatorio no es del grupo (no lo ofrece la seleccion): lo pide y lo muestra `requiredOptional`.
  return def.options
    .filter((option) => applied.includes(option.key) && !isRequired(option, context))
    .map((option) => ({ label: option.label, value: option.describe(value, context) }));
}

/**
 * Un paso con todos los opcionales en una seleccion multiple: se marcan y Enter pregunta solo lo marcado, en el orden
 * del catalogo, desde `initial` y con las respuestas de antes (cada pregunta arranca escrita y revalida con el contexto
 * actual). "Volver" en la primera pregunta vuelve a la seleccion; en la seleccion, al paso anterior. Lo marcado y lo
 * respondido quedan en el memo del paso, asi sobreviven a volver y avanzar (REV-68); lo que ya no esta disponible se
 * desmarca. Lo obligatorio no se ofrece (lo pide `requiredOptional`) pero sigue marcado. El resultado es
 * `composeOptionals`: lo desmarcado vuelve a `initial` (REV-65, REV-67). Sin nada para ofrecer, no pregunta y aplica
 * `composeOptionals` igual (los `cleared`), sin entrar en la historia. Escribe (`writes`) los `owns` de lo marcado: si
 * `finalize` vuelve por uno, el grupo retoma en la pregunta que lo escribe (la que lo declara en su `writes`), con lo
 * marcado y sin pasar por la seleccion.
 */
export function optionalGroup<S, K extends string, O, C>(def: OptionalGroupDef<S, K, O, C>): WizardStep<S> {
  const offeredIn = (context: C) =>
    def.options.filter((option) => option.available(context) && !isRequired(option, context));
  const requiredIn = (keys: readonly K[], context: C): K[] =>
    def.options
      .filter((option) => keys.includes(option.key) && isRequired(option, context))
      .map((option) => option.key);

  const reapply = (state: S, memo: StepMemo, from: 'applied' | 'marked'): Partial<S> => {
    assertCatalog(def.name, def.options, def.context(state));

    const { memo: refreshed, value } = recompose(def, state, memo, from);

    memo.set<OptionalGroupMemo<K, O>>(refreshed);

    return def.write(value, state);
  };

  return {
    // Para `finalize`: los campos de lo marcado (los de lo desmarcado quedan como en `initial`) y los de lo que el flujo
    // pide revisar (`preselected`), aunque se haya desmarcado o no se haya preguntado: por ejemplo, las alicuotas
    // copiadas en Repetir con otro monto. Si fallan, el grupo retoma en sus preguntas.
    writes: (state, memo) => {
      const marked = memo.get<OptionalGroupMemo<K, O>>()?.marked ?? [];
      const context = def.context(state);
      const preselected = def.preselected?.(context) ?? [];

      return def.options
        .filter(
          (option) => (marked.includes(option.key) || preselected.includes(option.key)) && option.available(context),
        )
        .flatMap((option) => option.owns);
    },
    // Sin nada para ofrecer, lo mismo que al pasar sin preguntar.
    auto: (state, memo) => (offeredIn(def.context(state)).length > 0 ? undefined : reapply(state, memo, 'marked')),
    // Al pasar sin preguntar (editar, `resume`): conserva lo marcado y respondido y toma lo que cambiaron los pasos
    // anteriores en los valores del grupo; lo que dejo de estar disponible se limpia como en la seleccion.
    reapply: (state, _previous, memo) => reapply(state, memo, 'applied'),
    dependsOn: def.dependsOn,
    name: def.name,
    run: async (state, { error, failedFields, failedState, memo }) => {
      const initial = def.read(state);
      // Al volver por un error de `finalize`, el contexto ve todo lo respondido (TUI-50): por ejemplo, las alicuotas
      // cuentan el exento que se respondio despues de ellas.
      const context = def.context(failedState ?? state);

      assertCatalog(def.name, def.options, context);

      const askedContext = (chosen: readonly K[]) => def.stepContext?.(context, chosen) ?? context;
      const offered = offeredIn(context);
      const refreshed = forgetChanged(
        def.options,
        memo.get<OptionalGroupMemo<K, O>>() ?? emptyMemo<K, O>(),
        context,
        def.preselected?.(context) ?? [],
      );

      // Las claves quedan guardadas aunque se vuelva sin confirmar: lo olvidado no se vuelve a olvidar.
      memo.set(refreshed);

      const { answers, memos, resetKeys, ...remembered } = refreshed;
      let picked = remembered.picked;
      let marked = keepAvailable(
        def.options,
        picked === undefined ? [...remembered.marked, ...(def.preselected?.(context) ?? [])] : remembered.marked,
        context,
      );

      // Volvio por un error de `finalize` en un campo de lo marcado: retoma en la pregunta que lo escribe, con lo marcado.
      // Si el campo es de uno que se desmarco (o no se pregunto), se marca: es el que hay que corregir.
      let resume = error && failedFields ? { fields: failedFields, message: error } : undefined;

      if (resume) {
        const failed = offered
          .filter((option) => option.owns.some((field) => failedFields?.includes(field)))
          .map((option) => option.key);

        marked = keepAvailable(def.options, [...new Set([...marked, ...failed])], context);
      }
      // El resultado, con lo marcado que uso guardado para `reapply` y para la seleccion: lo que marco la correccion de
      // `finalize` sigue marcado al volver al grupo.
      const finish = () => {
        memo.set<OptionalGroupMemo<K, O>>({
          ...(memo.get<OptionalGroupMemo<K, O>>() ?? refreshed),
          applied: marked,
          marked,
        });

        return def.write(composeOptionals(initial, marked, def.options, context, answers), state);
      };

      for (;;) {
        if (resume) {
          const chosen = keepAvailable(offered, marked, context);
          const done = await runWizard(
            offered
              .filter((option) => chosen.includes(option.key))
              .flatMap((option) => option.steps(askedContext(chosen))),
            initial,
            answers,
            { memos, resume },
          );

          resume = undefined;

          if (done) {
            return finish();
          }
        }

        const shown = composeOptionals(initial, marked, def.options, context, answers);
        const selection = await def.pick(
          def.message,
          offered.map((option) => ({
            description: option.describe(shown, context),
            name: option.label,
            value: option.key,
          })),
          keepAvailable(offered, marked, context),
        );

        if (selection === BACK) {
          return BACK;
        }

        const chosen = keepAvailable(offered, selection, context);

        // Lo obligatorio no estaba en la seleccion: sigue como estaba.
        picked = keepAvailable(def.options, [...chosen, ...requiredIn(picked ?? [], context)], context);
        marked = keepAvailable(def.options, [...chosen, ...requiredIn(marked, context)], context);
        memo.set<OptionalGroupMemo<K, O>>({ answers, marked, memos, picked, resetKeys });

        const done = await runWizard(
          offered
            .filter((option) => chosen.includes(option.key))
            .flatMap((option) => option.steps(askedContext(chosen))),
          initial,
          answers,
          { memos },
        );

        if (done) {
          return finish();
        }
      }
    },
  };
}

export interface RequiredOptionalDef<S, K extends string, O, C> {
  /** El opcional del grupo que se pide. */
  readonly key: K;
  /**
   * Prefijo de los pasos (`cf` da `cf:consumidor-documento`): unico, porque el mismo dato se puede pedir en dos puntos
   * del flujo.
   */
  readonly name: string;
  /**
   * Las preguntas del opcional que se piden, por nombre y en su orden: cada una es un paso del asistente, asi "Volver"
   * lleva a la anterior y, desde la primera, al paso anterior del flujo.
   */
  readonly questions: readonly string[];
  /** Muestra el motivo antes de la primera pregunta: lo inyecta `cli`. */
  readonly notice: (reason: string) => void;
  /** Si el dato ya esta en los valores del grupo (por ejemplo, pedido en un punto anterior del flujo): no se pide. */
  readonly answered?: (value: O) => boolean;
  /** El contexto, si no es el del grupo: por ejemplo, con algo que se consulto despues de los opcionales. */
  readonly context?: (state: S) => C;
  /**
   * Cuando todavia no se sabe si es obligatorio sin consultar algo (la cotizacion oficial de ARCA): mientras `when`, la
   * primera pregunta corre `resolve` antes de preguntar y, si con eso no es obligatorio, sigue sin preguntar (`NOT_ASKED`).
   */
  readonly pending?: {
    readonly resolve: (state: S) => Promise<void>;
    readonly when: (state: S) => boolean;
  };
}

/** La pregunta `name` del opcional con el contexto actual: si no esta, el flujo esta mal armado. */
function questionOf<K extends string, O, C>(option: OptionalDef<K, O, C>, context: C, name: string): WizardStep<O> {
  const step = option.steps(context).find((candidate) => candidate.name === name);

  if (!step) {
    throw new Error(`El opcional ${option.key} no tiene la pregunta ${name}.`);
  }

  return step;
}

/**
 * Un opcional del grupo como preguntas obligatorias, con su motivo (`required`): solo mientras es obligatorio y no esta
 * respondido (en los valores del grupo, `answered`, o elegido en la seleccion y completo). Un paso del asistente por
 * pregunta (`questions`). Lo respondido queda en el memo del grupo (`memoOf`): al volver, cada pregunta arranca con lo
 * escrito, y lo que cambia de contexto (`resetWhen`) se olvida igual que en el grupo, tambien para decidir si se
 * saltea. Con todas respondidas se marca: si deja de ser obligatorio, el grupo lo muestra como opcional marcado y con
 * lo escrito. Cada paso escribe solo los `owns` del opcional.
 */
export function requiredOptional<S, K extends string, O, C>(
  group: OptionalGroupDef<S, K, O, C>,
  def: RequiredOptionalDef<S, K, O, C>,
): Array<WizardStep<S>> {
  const option = group.options.find((candidate) => candidate.key === def.key);

  if (!option) {
    throw new Error(`El grupo ${group.name} no tiene el opcional ${def.key}.`);
  }

  const contextOf = def.context ?? group.context;
  const reasonFor = (context: C) => (option.available(context) ? option.required?.(context) : undefined);
  const refreshed = (memo: StepMemo | undefined, context: C) =>
    forgetChanged(
      group.options,
      memo?.get<OptionalGroupMemo<K, O>>() ?? emptyMemo<K, O>(),
      context,
      group.preselected?.(context) ?? [],
    );
  /** Respondido: en los valores del grupo, o elegido en la seleccion y completo (sin mirar lo que marcan estos pasos). */
  const isAnswered = (state: S, memo: StepMemo | undefined, context: C) => {
    const remembered = refreshed(memo, context);

    return (
      def.answered?.(group.read(state)) === true ||
      (remembered.picked?.includes(def.key) === true &&
        replay(option.steps(context), group.read(state), remembered.answers) !== undefined)
    );
  };

  return def.questions.map((question, index): WizardStep<S> => {
    const first = index === 0;

    return {
      memoOf: group.name,
      name: `${def.name}:${question}`,
      run: async (state, { error, failedFields, memo }) => {
        let context = contextOf(state);

        // Recien con la consulta se sabe si es obligatorio: si no lo es, sigue sin preguntar.
        if (first && reasonFor(context) === undefined && def.pending?.when(state)) {
          await def.pending.resolve(state);
          context = contextOf(state);

          if (reasonFor(context) === undefined) {
            return NOT_ASKED as Partial<S>;
          }
        }

        assertCatalog(group.name, group.options, context);

        const remembered = refreshed(memo, context);

        memo.set(remembered);

        if (first) {
          def.notice(reasonFor(context)?.reason ?? '');
        }

        const current = group.read(state);
        const steps = option.steps(context);
        const before = remembered.answers.get(question);
        const result = await questionOf(option, context, question).run(current, {
          error,
          failedFields,
          memo: stepMemo(remembered.memos, question),
          previous: before,
        });

        if (result === BACK) {
          return BACK;
        }

        // Como en el asistente: si la respuesta cambio, las preguntas que dependen de ella olvidan la suya.
        if (!isDeepStrictEqual(before, result)) {
          for (const name of dependentsOf(steps, question, before, result)) {
            remembered.answers.delete(name);
            remembered.memos.delete(name);
          }
        }

        remembered.answers.set(question, result);

        const complete = replay(steps, current, remembered.answers) !== undefined;

        memo.set<OptionalGroupMemo<K, O>>({
          ...remembered,
          marked: complete ? keepAvailable(group.options, [...remembered.marked, def.key], context) : remembered.marked,
        });

        return group.write({ ...current, ...pickOwned({ ...current, ...result }, option.owns) }, state);
      },
      // Al pasar sin preguntar (editar, `resume`): solo sus `owns`, sobre los valores actuales del grupo.
      reapply: (state, previous) => {
        const current = group.read(state);

        return group.write({ ...current, ...pickOwned(group.read({ ...state, ...previous }), option.owns) }, state);
      },
      skip: (state, memo) => {
        const context = contextOf(state);

        if (reasonFor(context) === undefined && !(first && def.pending?.when(state))) {
          return true;
        }

        return (
          isAnswered(state, memo, context) || Boolean(questionOf(option, context, question).skip?.(group.read(state)))
        );
      },
      writes: (state, memo) => {
        const writes = questionOf(option, contextOf(state), question).writes;

        return typeof writes === 'function'
          ? writes(group.read(state), stepMemo(refreshed(memo, contextOf(state)).memos, question))
          : (writes ?? []);
      },
    };
  });
}
