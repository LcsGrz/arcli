import { ARCA_LOCAL_CURRENCY_CODE } from '../../modules/catalog/currency-codes';
import { normalizeClientAlias } from '../../modules/clients/client-rules';
import { currencyChoices } from '../../modules/interactive/choices';
import { BACK, type Back, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { addItem, type ItemInput, itemInputProblem } from '../../modules/items/item-actions';
import { itemAliasTakenError } from '../../modules/items/item-errors';
import type { ItemStore, StoredItem } from '../../modules/items/item-store';
import { formatItemAsText } from '../../modules/items/items.presenter';
import { writeTerminalOutput } from '../../ui';
import type { LocalSaved } from '../local-clients';

import { LOCAL_DATA_WARNINGS, writeClientWarnings } from './clients-shared';
import { askTextStep, chooseStep } from './prompts';
import { offerToAdd } from './saved-list-menu';
import { askItemUnit } from './steps/billing-items';
import { SKIP_HINT } from './text-hints';

/*
 * "Agregar un ítem" del menú Ítems, con las preguntas que también usa Editar, y lo que comparte con cambiar precios.
 * Cada dato es un flag de `arcli items agregar`.
 */

/** La base del CUIT de la config, abierta recién en la primera operación: sin CUIT, el error sale al usarla. */
export interface ItemsContext {
  readonly items: () => LocalSaved<ItemStore>;
}

export function writeItemWarnings(context: ItemsContext): void {
  writeClientWarnings(LOCAL_DATA_WARNINGS, context.items().takeBackupWarnings());
}

// ---------------------------------------------------------------------------------------------------------------
// Las preguntas
// ---------------------------------------------------------------------------------------------------------------

export const PRICE_QUESTION = 'Precio final, con IVA incluido';

/** El alias que ya usa otro: lo mismo que diría el guardado, antes de seguir preguntando. */
export function aliasProblem(others: readonly StoredItem[], text: string): string | true {
  const alias = normalizeClientAlias(text);

  return alias.ok && others.some((item) => item.alias === alias.value)
    ? itemAliasTakenError().message
    : itemInputProblem({ alias: text });
}

export const askDescription = (previous: string | undefined): Promise<Back | string> =>
  askTextStep('Descripción, como sale en el comprobante:', {
    previousAnswer: previous,
    validate: (text) => itemInputProblem({ descripcion: text }),
  });

export const askPrice = (question: string, previous: string | undefined): Promise<Back | string> =>
  askTextStep(question, {
    inputHelp: 'como 15.000 o 1.500,50',
    previousAnswer: previous,
    validate: (text) => itemInputProblem({ precio: text }),
  });

export const askUnit = (previous: string | undefined): Promise<Back | string> =>
  askItemUnit(previous, (text) => itemInputProblem({ unidad: text }));

export const askCurrency = (previous: string | undefined): Promise<Back | string> =>
  chooseStep('Moneda del precio:', currencyChoices(), previous ?? ARCA_LOCAL_CURRENCY_CODE, undefined, {
    filter: true,
  });

// ---------------------------------------------------------------------------------------------------------------
// Agregar
// ---------------------------------------------------------------------------------------------------------------

type NewItem = Omit<ItemInput, 'codigo'>;

/** Una pregunta de texto o de lista como paso: Esc vuelve y, al volver, arranca con lo respondido. */
function step<K extends keyof NewItem>(
  name: K,
  ask: (previous: string | undefined) => Promise<Back | string>,
): WizardStep<NewItem> {
  return {
    name,
    run: async (_state, { previous }) => {
      const answer = await ask(previous?.[name]);

      return answer === BACK ? BACK : { [name]: answer.trim() || undefined };
    },
  };
}

/** Lo de `items agregar`, sin el código (se carga al editar). Guarda al final: Esc no deja nada a medias. */
export async function addItemFlow(context: ItemsContext): Promise<undefined> {
  // Antes de preguntar: una base que no se puede leer se avisa sin hacer cargar nada.
  const saved = await context.items().store.list();
  const answer = await runWizard<NewItem>(
    [
      step('descripcion', askDescription),
      step('precio', (previous) => askPrice(`${PRICE_QUESTION}:`, previous)),
      step('unidad', askUnit),
      step('moneda', askCurrency),
      step('alias', (previous) =>
        askTextStep('Alias, un nombre corto para encontrarlo:', {
          hint: SKIP_HINT,
          previousAnswer: previous,
          validate: (text) => (text.trim() ? aliasProblem(saved, text) : true),
        }),
      ),
    ],
    {},
  );

  if (!answer) {
    return;
  }

  writeTerminalOutput(formatItemAsText(await addItem(context.items().store, answer), { saved: true }));
  writeItemWarnings(context);
}

/** Sin ítems guardados, en Buscar y en cambiar precios: lo dice y ofrece agregar uno. */
export function offerFirstItem(context: ItemsContext): Promise<undefined> {
  return offerToAdd<undefined>({
    add: () => addItemFlow(context),
    addLabel: 'un ítem',
    emptyNotice: 'Todavía no guardaste ítems.',
  });
}
