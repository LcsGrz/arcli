import { ARCA_LOCAL_CURRENCY_CODE, isSameCurrency, toIsoCurrencyCode } from '../../modules/catalog/currency-codes';
import { normalizeClientAlias } from '../../modules/clients/client-rules';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { currencyChoices } from '../../modules/interactive/choices';
import { amountQuestion } from '../../modules/interactive/steps/amount';
import { BACK, type Back, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { addItem, type ItemInput, itemInputProblem } from '../../modules/items/item-actions';
import { itemAliasTakenError } from '../../modules/items/item-errors';
import { isAliasTaken } from '../../modules/items/item-rules';
import type { ItemStore, StoredItem } from '../../modules/items/item-store';
import { formatItemAsText } from '../../modules/items/items.presenter';
import { writeTerminalOutput } from '../../ui';
import type { LocalSaved } from '../local-clients';

import { LOCAL_DATA_WARNINGS, writeClientWarnings } from './clients-shared';
import { askTextStep, chooseStep } from './prompts';
import { askItemUnit } from './steps/billing-items';
import { SKIP_HINT } from './text-hints';

/*
 * "Agregar un ítem" del menú Ítems, con las preguntas que también usa Editar, y lo que comparte con cambiar precios.
 * Cada dato es un flag de `arcli items agregar`.
 */

/** La base del CUIT de la config, abierta recién en la primera operación: sin CUIT, el error sale al usarla. */
export interface ItemsContext {
  readonly config: Pick<ArcliConfig, 'asistente'>;
  readonly items: () => LocalSaved<ItemStore>;
}

export function writeItemWarnings(context: ItemsContext): void {
  writeClientWarnings(LOCAL_DATA_WARNINGS, context.items().takeBackupWarnings());
}

// ---------------------------------------------------------------------------------------------------------------
// Las preguntas
// ---------------------------------------------------------------------------------------------------------------

/** La pregunta del precio, con la moneda si ya se sabe y no es pesos: "Precio final en USD, con IVA incluido:". */
export const priceQuestion = (currency?: string): string =>
  `${amountQuestion('Precio final', currency).slice(0, -1)}, con IVA incluido:`;

/** El alias que ya usa otro: lo mismo que diría el guardado, antes de seguir preguntando. */
export function aliasProblem(others: readonly StoredItem[], text: string): string | true {
  const alias = normalizeClientAlias(text);

  return alias.ok && isAliasTaken(others, alias.value)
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

/** Arranca en la moneda de antes, escrita en ISO o de ARCA; sin ella, pesos. */
export function askCurrency(previous = ARCA_LOCAL_CURRENCY_CODE): Promise<Back | string> {
  const choices = currencyChoices();
  const same = choices.find(({ value }) => isSameCurrency(value, previous));

  // Una guardada que no está en la lista (una sin código ISO) tiene su fila: si no, Enter la pasaría a pesos.
  return chooseStep(
    'Moneda del precio:',
    same ? choices : [{ name: toIsoCurrencyCode(previous), value: previous }, ...choices],
    same?.value ?? previous,
    undefined,
    { filter: true },
  );
}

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
      step('precio', (previous) => askPrice(priceQuestion(), previous)),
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

/** Sin ítems guardados: lo que se dice y lo que se ofrece, en Buscar y en cambiar precios. */
export const firstItemOffer = (
  context: ItemsContext,
): { readonly add: () => Promise<undefined>; readonly addLabel: string; readonly emptyNotice: string } => ({
  add: () => addItemFlow(context),
  addLabel: 'un ítem',
  emptyNotice: 'Todavía no guardaste ítems.',
});
