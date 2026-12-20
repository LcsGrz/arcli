import {
  type AssociatedFamily,
  familyKeywords,
  groupNewOptions,
  type KindGroup,
} from '../../modules/interactive/associated-kinds';
import { initialVoucherKind, type InteractiveChoice } from '../../modules/interactive/choices';
import type { NewOption } from '../../modules/interactive/new-options';
import { BACK, type Back, requireStepValue } from '../../modules/interactive/wizard';

import { markIfNew } from './new-mark';
import { chooseStep } from './prompts';

type Option<T> = InteractiveChoice<T> & {
  readonly newOption?: NewOption;
};

interface TwoStepsOptions<T extends { readonly shortcut: string }, R> {
  readonly familyQuestion: string;
  readonly groups: ReadonlyArray<KindGroup<Option<T>>>;
  /**
   * Lo que se hace con el comprobante elegido. `BACK` vuelve a la pregunta anterior (la lista de la familia o, con una
   * sola opcion, la de las familias); cualquier otra cosa termina y es el resultado.
   */
  readonly onPicked: (value: T) => Promise<R | Back>;
  /** Lo elegido antes: al volver, la lista de su familia y esa opcion arrancan marcadas. */
  readonly previous?: T;
}

/**
 * Elegir un comprobante en dos pasos: la familia y, adentro, el comprobante (la familia con una sola opcion no
 * pregunta). Es el de las notas ("¿Sobre qué comprobante?") y el de "Cargar un archivo". Escribir en la lista de
 * familias encuentra por nombre y por los atajos y codigos de sus opciones. Esc vuelve un nivel, con lo elegido
 * marcado; desde las familias, devuelve `BACK`.
 */
export async function chooseKindInTwoSteps<T extends { readonly shortcut: string }, R>(
  options: TwoStepsOptions<T, R>,
): Promise<R | Back> {
  const { familyQuestion, groups, onPicked } = options;
  let picked: T | undefined = options.previous;
  let family: AssociatedFamily | undefined = groups.find((group) =>
    group.options.some((option) => option.value === picked),
  )?.family;

  for (;;) {
    const chosen = await chooseStep(
      familyQuestion,
      groups.map((group) =>
        markIfNew(
          {
            description: group.description,
            keywords: familyKeywords(group.options),
            name: group.name,
            value: group.family,
          },
          groupNewOptions(group),
        ),
      ),
      family,
      undefined,
      { filter: true },
    );

    if (chosen === BACK) {
      return BACK;
    }

    family = chosen;
    const group = requireStepValue(
      groups.find((item) => item.family === chosen),
      'la familia del comprobante',
    );
    const only = group.options.length === 1 ? group.options[0]?.value : undefined;

    for (;;) {
      const value: T | Back =
        only ??
        (await chooseStep(
          group.question,
          group.options.map(({ newOption, ...option }) => (newOption ? markIfNew(option, newOption) : option)),
          // La elegida antes si es de esta familia; si no, la C.
          group.options.some((option) => option.value === picked) ? picked : initialVoucherKind(group.options),
          undefined,
          { filter: true },
        ));

      if (value === BACK) {
        break;
      }

      picked = value;

      const result = await onPicked(value);

      if (result !== BACK) {
        return result;
      }

      // Sin segundo nivel, Volver desde lo elegido vuelve a las familias.
      if (only) {
        break;
      }
    }
  }
}
