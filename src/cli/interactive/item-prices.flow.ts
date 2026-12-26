import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { BACK, type Back, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { saveItemPrices } from '../../modules/items/item-actions';
import {
  countByCurrency,
  type ItemPricesPlan,
  percentageProblem,
  planItemPrices,
  type PriceDirection,
  roundingProblem,
} from '../../modules/items/item-prices';
import type { StoredItem } from '../../modules/items/item-store';
import {
  formatItemPricesPlanAsText,
  formatItemPricesSavedText,
  otherCurrenciesText,
} from '../../modules/items/items.presenter';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { confirmChange } from '../confirm-below';

import { firstItemOffer, type ItemsContext, writeItemWarnings } from './item-add.flow';
import { savedItemRows } from './item-rows';
import { askTextStep, chooseManyStep, chooseOrTypeStep, chooseStep } from './prompts';
import { offerToAdd } from './saved-list-menu';

/*
 * "Aumentar precios" y "Reducir precios" del menú Ítems, como `arcli items aumentar` y `reducir`: el porcentaje, a
 * cuáles, el redondeo, la tabla de antes y después y la pregunta. Se guardan todos o ninguno.
 */

/** La respuesta de "¿A cuáles?" que abre la selección; las otras son el código de una moneda. */
const SOME = 'algunos';
const NO_ROUNDING = 'no';

interface PricesState {
  readonly percentage?: string;
  readonly picked?: readonly string[];
  readonly rounding?: string;
  /** Una moneda (todos los de ella) o `SOME`. */
  readonly target?: string;
}

/** "Todos los que están en pesos (3)" primero; después, los de cada otra moneda y "Elegir algunos". */
function targetChoices(items: readonly StoredItem[]) {
  const currencies = countByCurrency(items).toSorted(
    (a, b) => Number(b.currency === 'ARS') - Number(a.currency === 'ARS'),
  );

  return [
    ...currencies.map(({ count, currency }) => ({
      name: `Todos los que están en ${currency === 'ARS' ? 'pesos' : currency} (${count})`,
      value: currency,
    })),
    { name: 'Elegir algunos', value: SOME },
  ];
}

const ROUNDING_ROWS = [
  { label: 'Sin redondear', value: NO_ROUNDING },
  ...['10', '100', '1.000'].map((value) => ({ keywords: value.replace('.', ''), label: value, value })),
];

function priceSteps(items: readonly StoredItem[], direction: PriceDirection): Array<WizardStep<PricesState>> {
  return [
    {
      name: 'porcentaje',
      run: async (_state, { previous }) => {
        const percentage = await askTextStep(
          `¿Qué porcentaje ${direction === 'aumentar' ? 'aumentamos' : 'reducimos'}?`,
          {
            inputHelp: 'como 10 o 8,3',
            previousAnswer: previous?.percentage,
            validate: (text) => percentageProblem(text, direction),
          },
        );

        return percentage === BACK ? BACK : { percentage };
      },
    },
    {
      name: 'cuales',
      run: async (_state, { previous }) => {
        const target = await chooseStep('¿A cuáles?', targetChoices(items), previous?.target);

        return target === BACK ? BACK : { target };
      },
    },
    {
      name: 'algunos',
      skip: ({ target }) => target !== SOME,
      run: async (_state, { previous }) => {
        const rows = savedItemRows(items).map(({ label, short, value }) => ({ name: label, short, value: value.id }));

        for (;;) {
          const picked = await chooseManyStep('¿Cuáles cambiamos?', rows, previous?.picked);

          if (picked === BACK) {
            return BACK;
          }

          if (picked.length > 0) {
            return { picked };
          }

          writeTerminalOutput(noticePanel('Marcá al menos uno con la barra espaciadora.', 'warning'));
        }
      },
    },
    {
      name: 'redondeo',
      run: async (_state, { previous }): Promise<Back | PricesState> => {
        const rounding = await chooseOrTypeStep<string>('¿A qué múltiplo redondeamos?', ROUNDING_ROWS, {
          help: 'Elegí uno o escribí otro, por ejemplo 500.',
          parse: (text) => text,
          preferTyped: true,
          previous: previous?.rounding,
          validate: roundingProblem,
        });

        return rounding === BACK ? BACK : { rounding };
      },
    },
  ];
}

const planOf = (
  items: readonly StoredItem[],
  direction: PriceDirection,
  { percentage = '', picked = [], rounding, target }: PricesState,
): ItemPricesPlan =>
  planItemPrices(items, {
    currency: target === SOME ? undefined : target,
    direction,
    percentage,
    refs: target === SOME ? picked : [],
    rounding: rounding === NO_ROUNDING ? undefined : rounding,
  });

export async function changeItemPricesFlow(context: ItemsContext, direction: PriceDirection): Promise<void> {
  const items = await context.items().store.list();

  if (items.length === 0) {
    return offerToAdd(firstItemOffer(context));
  }

  let plan: ItemPricesPlan | undefined;

  // Con un plan que no se puede armar (un precio que quedaría en 0, ninguno que cambie), se avisa y vuelve a la última
  // pregunta.
  const answer = await runWizard(priceSteps(items, direction), {}, new Map(), {
    confirm: async (state): Promise<Back | void> => {
      try {
        // Con lo guardado ahora, no con lo de antes de las preguntas.
        plan = planOf(await context.items().store.list(), direction, state);
      } catch (error) {
        if (!(error instanceof InputValidationError)) {
          throw error;
        }

        writeTerminalOutput(noticePanel([error.message, error.suggestion].filter(Boolean).join(' '), 'warning'));

        return BACK;
      }
    },
  });

  if (
    !answer ||
    !plan ||
    !(await confirmChange(
      formatItemPricesPlanAsText(plan, otherCurrenciesText(plan.otherCurrencies)),
      '¿Cambiamos los precios?',
      'Sí, cambiarlos',
      'No, dejarlos como están',
      'No se cambió ningún precio.',
    ))
  ) {
    return;
  }

  try {
    await saveItemPrices(context.items().store, plan);
  } catch (error) {
    if (!(error instanceof AppError && error.code === 'ITEM_CHANGED')) {
      throw error;
    }

    writeTerminalOutput(noticePanel(`${error.message} Repetí el cambio para ver los precios de ahora.`, 'warning'));

    return;
  }

  writeTerminalOutput(formatItemPricesSavedText(plan, { shown: true }));
  writeItemWarnings(context);
}
