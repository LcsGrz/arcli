import { Separator } from '@inquirer/core';

import { AppError } from '../../lib/errors/app-error';
import { parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import { ARCA_LOCAL_CURRENCY_CODE } from '../../modules/catalog/currency-codes';
import { formatCurrencyLabel, formatMoneyLabel } from '../../modules/catalog/labels';
import { amountInputText } from '../../modules/interactive/amount-input';
import { amountQuestion } from '../../modules/interactive/steps/amount';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { type ClearableItemField, editItem, type ItemInput, itemInputProblem } from '../../modules/items/item-actions';
import { parseItemCurrency } from '../../modules/items/item-rules';
import type { ItemStore, StoredItem } from '../../modules/items/item-store';
import { formatItemAsText, formatItemRemovalNotice, formatItemRemovedText } from '../../modules/items/items.presenter';
import { bold, colorize, noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';
import { loadLocalRuntime } from '../arca-runtime';
import { confirmChange } from '../confirm-below';
import { type LocalSaved, openLocalItems } from '../local-clients';
import type { GlobalCliOptions } from '../types';

import { actionChoice } from './action-choice';
import {
  addItemFlow,
  aliasProblem,
  askCurrency,
  askDescription,
  askPrice,
  askUnit,
  type ItemsContext,
  offerFirstItem,
  PRICE_QUESTION,
  writeItemWarnings,
} from './item-add.flow';
import { changeItemPricesFlow } from './item-prices.flow';
import { SAVED_ITEMS_HELP, savedItemRows } from './item-rows';
import { askTextStep, type Choice, chooseStep, fitPageSize } from './prompts';
import { withReadableBase } from './saved-clients';
import { browseSavedList, runOptionMenu } from './saved-list-menu';

/*
 * El menú "Ítems" del asistente: buscar, ver, agregar, editar, eliminar y cambiar precios, con los mismos casos de uso
 * que `arcli items`. Cada dato que pregunta es un flag de `items agregar` o `items editar`. Sin ARCA.
 */

/** Lo que hace `withReadableBase` en este menú si la base no se puede leer. */
const UNREADABLE = {
  base: 'clientes e ítems',
  otherwise: undefined,
  then: 'no se pueden ver ni guardar ítems',
} as const;

type EditField = 'alias' | 'codigo' | 'descripcion' | 'moneda' | 'precio' | 'unidad';

const LABELS: Readonly<Record<EditField, string>> = {
  alias: 'Alias',
  codigo: 'Código',
  descripcion: 'Descripción',
  moneda: 'Moneda',
  precio: 'Precio',
  unidad: 'Unidad',
};

/** En el orden de la lista de Editar. */
const FIELDS: readonly EditField[] = ['descripcion', 'precio', 'unidad', 'moneda', 'alias', 'codigo'];

// ---------------------------------------------------------------------------------------------------------------
// Editar
// ---------------------------------------------------------------------------------------------------------------

/** Lo que se va a guardar con "Listo", como se escribió; `''` vacía el dato. */
type Draft = Partial<Readonly<Record<EditField, string>>>;

const DONE = 'listo';
const CLEARABLE: readonly EditField[] = ['alias', 'codigo'] satisfies readonly ClearableItemField[];

/** Lo guardado, como se escribe en cada pregunta. */
function storedText(item: StoredItem): Draft {
  return {
    alias: item.alias ?? '',
    codigo: item.codigo ?? '',
    descripcion: item.descripcion,
    moneda: item.moneda,
    precio: amountInputText(item.precio),
    unidad: item.unidad,
  };
}

/** Un dato como se ve en la lista. */
function shownValue(field: EditField, values: Draft): string {
  const value = values[field] ?? '';

  if (value === '') {
    return colorize('sin cargar', 'muted');
  }

  const currency = parseItemCurrency(values.moneda ?? ARCA_LOCAL_CURRENCY_CODE);

  if (field === 'moneda') {
    return formatCurrencyLabel(currency) ?? currency;
  }

  const price = field === 'precio' ? parseArgentineAmount(value, { allowZero: true }) : undefined;

  return price?.ok ? formatMoneyLabel(price.value, currency) : value;
}

function askField(field: EditField, values: Draft, others: readonly StoredItem[]): Promise<Back | string> {
  const current = values[field];

  switch (field) {
    case 'descripcion':
      return askDescription(current);
    case 'precio':
      return askPrice(amountQuestion(PRICE_QUESTION, values.moneda), current);
    case 'unidad':
      return askUnit(current);
    case 'moneda':
      return askCurrency(current);
    case 'alias':
    case 'codigo':
      return askTextStep(`${LABELS[field]}:`, {
        hint: current ? '(vacío lo borra)' : undefined,
        previousAnswer: current,
        validate: (text) => {
          if (!text.trim()) {
            return true;
          }

          return field === 'alias' ? aliasProblem(others, text) : itemInputProblem({ codigo: text });
        },
      });
  }
}

/** Guarda lo cambiado, como `items editar`. Si otro ARCLI cambió el ítem mientras tanto, lo dice y no pisa lo suyo. */
async function saveEdit(context: ItemsContext, item: StoredItem, draft: Draft): Promise<boolean> {
  const fields = FIELDS.filter((field) => draft[field] !== undefined);

  if (fields.length === 0) {
    return false;
  }

  const clear = fields.filter((field): field is ClearableItemField => CLEARABLE.includes(field) && draft[field] === '');
  const input: ItemInput = Object.fromEntries(Object.entries(draft).filter(([, value]) => value !== ''));

  try {
    // Sin nada que escribir (vaciar lo que ya estaba vacío), no se guarda.
    if (clear.length === 0 && Object.keys(input).length === 0) {
      return false;
    }

    await editItem(context.items().store, item.id, input, clear, item.updatedAt);

    return true;
  } catch (error) {
    if (!(error instanceof AppError && error.code === 'ITEM_CHANGED')) {
      throw error;
    }

    writeTerminalOutput(
      noticePanel(
        'Otro ARCLI cambió este ítem mientras lo editabas: no se guardaron tus cambios. Abajo está lo que guardó; repetí el cambio si hace falta.',
        'warning',
      ),
    );

    return false;
  }
}

/** Editar: una fila por dato con su valor y, al pie, "✓ Listo", que guarda. Esc vuelve sin guardar. */
async function editItemFlow(context: ItemsContext, item: StoredItem): Promise<boolean> {
  const others = (await context.items().store.list()).filter(({ id }) => id !== item.id);
  const stored = storedText(item);
  let draft: Draft = {};
  let last: typeof DONE | EditField | undefined;

  for (;;) {
    const values = { ...stored, ...draft };
    const choices: Array<Choice<typeof DONE | EditField> | Separator> = [
      ...FIELDS.map((field) => ({
        name: `${LABELS[field]} ${uiSymbol('dash')} ${shownValue(field, values)}`,
        short: LABELS[field],
        value: field,
      })),
      new Separator(' '),
      actionChoice('check', bold('Listo'), DONE, { description: 'Guardar los cambios' }),
    ];
    const answer = await chooseStep('¿Qué querés modificar?', choices, last, fitPageSize(choices.length));

    if (answer === BACK) {
      return false;
    }

    if (answer === DONE) {
      return saveEdit(context, item, draft);
    }

    last = answer;

    const value = await askField(answer, values, others);

    // Lo que queda igual no se guarda: otro ARCLI puede haberlo cambiado.
    if (value !== BACK) {
      const next = { ...draft, [answer]: value.trim() };

      if (next[answer] === stored[answer]) {
        delete next[answer];
      }

      draft = next;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// La ficha y el menú
// ---------------------------------------------------------------------------------------------------------------

type SheetAction = 'editar' | 'eliminar';

/** La ficha y qué hacer con el ítem. Esc vuelve a la lista; después de eliminar, también. */
async function itemSheet(context: ItemsContext, chosen: StoredItem): Promise<void> {
  let item = chosen;
  let last: SheetAction | undefined;

  writeTerminalOutput(formatItemAsText(item));

  for (;;) {
    const action = await chooseStep<SheetAction>(
      `¿Qué hacemos con ${item.descripcion}?`,
      [
        { description: 'Cambiar uno o varios datos', name: 'Editar', value: 'editar' },
        { description: 'Lo emitido no cambia', name: 'Eliminar', value: 'eliminar' },
      ],
      last,
    );

    if (action === BACK) {
      return;
    }

    last = action;

    if (action === 'editar') {
      const saved = await editItemFlow(context, item);

      item = (await context.items().store.list()).find(({ id }) => id === item.id) ?? item;
      writeTerminalOutput(formatItemAsText(item, { saved }));
      writeItemWarnings(context);
      continue;
    }

    if (
      await confirmChange(
        formatItemRemovalNotice(item),
        '¿Lo eliminamos?',
        'Sí, eliminar',
        'No, dejarlo',
        'No se eliminó nada: el ítem sigue guardado.',
      )
    ) {
      await context.items().store.remove(item.id);
      writeTerminalOutput(formatItemRemovedText(item));
      writeItemWarnings(context);

      return;
    }
  }
}

/** "Buscar un ítem": la lista con búsqueda, los más usados arriba; elegir uno abre su ficha y vuelve a la lista. */
async function searchItemsFlow(context: ItemsContext): Promise<void> {
  if ((await context.items().store.list()).length === 0) {
    return offerFirstItem(context);
  }

  await browseSavedList<StoredItem, never>({
    add: () => addItemFlow(context),
    addLabel: 'un ítem',
    emptyNotice: 'Todavía no guardaste ítems.',
    help: SAVED_ITEMS_HELP,
    keyOf: (item) => item.id,
    load: () => context.items().store.list(),
    open: async (item) => {
      await itemSheet(context, item);

      return undefined;
    },
    question: '¿Qué ítem?',
    rows: savedItemRows,
  });
}

type ItemsOption = 'agregar' | 'aumentar' | 'buscar' | 'reducir';

function runItemsOption(context: ItemsContext, option: ItemsOption): Promise<void> {
  switch (option) {
    case 'buscar':
      return searchItemsFlow(context);
    case 'agregar':
      return addItemFlow(context);
    case 'aumentar':
    case 'reducir':
      return changeItemPricesFlow(context, option);
  }
}

/** "Ítems", como `arcli items`. Un error se muestra y vuelve a este menú; Ctrl+C vuelve al principal. */
export async function runItemsMenu(options: GlobalCliOptions): Promise<void> {
  const { config } = loadLocalRuntime(options);
  let opened: LocalSaved<ItemStore> | undefined;
  const context: ItemsContext = { items: () => (opened ??= openLocalItems(config)) };

  await runOptionMenu<ItemsOption>(
    '¿Qué querés hacer con tus ítems?',
    [
      {
        description: 'Ver, editar o eliminar; los más usados arriba',
        name: 'Buscar un ítem',
        value: 'buscar',
      },
      { description: 'Descripción, precio, unidad y moneda', name: 'Agregar un ítem', value: 'agregar' },
      { description: 'En un porcentaje, todos o algunos', name: 'Aumentar precios', value: 'aumentar' },
      { description: 'En un porcentaje, todos o algunos', name: 'Reducir precios', value: 'reducir' },
    ],
    (option) => withReadableBase(() => runItemsOption(context, option), UNREADABLE),
  );
}
