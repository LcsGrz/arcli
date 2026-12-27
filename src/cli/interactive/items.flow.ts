import { Separator } from '@inquirer/core';

import { AppError } from '../../lib/errors/app-error';
import { parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import { ARCA_LOCAL_CURRENCY_CODE, isSameCurrency } from '../../modules/catalog/currency-codes';
import { formatCurrencyLabel, formatMoneyLabel } from '../../modules/catalog/labels';
import { amountInputText } from '../../modules/interactive/amount-input';
import { BACK, type Back } from '../../modules/interactive/wizard';
import {
  CLEARABLE_ITEM_FIELDS,
  type ClearableItemField,
  editItem,
  type ItemInput,
  itemInputProblem,
} from '../../modules/items/item-actions';
import { parseItemCurrency } from '../../modules/items/item-rules';
import type { ItemStore, StoredItem } from '../../modules/items/item-store';
import { itemsFile } from '../../modules/items/items.export';
import { formatItemAsText, formatItemRemovalNotice, formatItemRemovedText } from '../../modules/items/items.presenter';
import { colorize, noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';
import { loadLocalRuntime } from '../arca-runtime';
import { confirmChange } from '../confirm-below';
import { formatExportedList } from '../export-file';
import { type LocalSaved, openLocalItems } from '../local-clients';
import type { GlobalCliOptions } from '../types';

import { actionChoice } from './action-choice';
import { exportFileFlow } from './export-file.flow';
import {
  addItemFlow,
  aliasProblem,
  askCurrency,
  askDescription,
  askPrice,
  askUnit,
  firstItemOffer,
  type ItemsContext,
  priceQuestion,
  writeItemWarnings,
} from './item-add.flow';
import { changeItemPricesFlow } from './item-prices.flow';
import { SAVED_ITEMS_HELP, savedItemRows } from './item-rows';
import { markIfNew } from './new-mark';
import { askTextStep, type Choice, chooseStep, fitPageSize } from './prompts';
import { withReadableBase } from './saved-clients';
import { browseSavedList, runOptionMenu } from './saved-list-menu';

/*
 * El menú "Ítems" del asistente: buscar, ver, agregar, editar, eliminar, cambiar precios y exportar, con los mismos casos de uso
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
const CLEARABLE: readonly EditField[] = CLEARABLE_ITEM_FIELDS;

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
      return askPrice(priceQuestion(values.moneda), current);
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
      actionChoice('check', 'Listo', DONE, { description: 'Guardar los cambios' }),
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

      const unchanged =
        answer === 'moneda' ? isSameCurrency(next.moneda ?? '', stored.moneda ?? '') : next[answer] === stored[answer];

      if (unchanged) {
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
  await browseSavedList<StoredItem, never>({
    ...firstItemOffer(context),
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

/** "Exportar tus ítems", como `arcli items --exportar`. */
async function exportItems(context: ItemsContext): Promise<void> {
  const items = await context.items().store.list();

  if (items.length === 0) {
    writeTerminalOutput(noticePanel(firstItemOffer(context).emptyNotice, 'muted'));

    return;
  }

  await exportFileFlow({
    command: 'arcli items',
    config: context.config,
    content: itemsFile(items),
    name: 'items',
    text: (file) => formatExportedList(file, items.length, ['ítem', 'ítems']),
  });
}

type ItemsOption = 'agregar' | 'aumentar' | 'buscar' | 'exportar' | 'reducir';

function runItemsOption(context: ItemsContext, option: ItemsOption): Promise<void> {
  switch (option) {
    case 'buscar':
      return searchItemsFlow(context);
    case 'agregar':
      return addItemFlow(context);
    case 'aumentar':
    case 'reducir':
      return changeItemPricesFlow(context, option);
    case 'exportar':
      return exportItems(context);
  }
}

/** "Ítems", como `arcli items`. Un error se muestra y vuelve a este menú; Ctrl+C vuelve al principal. */
export async function runItemsMenu(options: GlobalCliOptions): Promise<void> {
  const { config } = loadLocalRuntime(options);
  let opened: LocalSaved<ItemStore> | undefined;
  const context: ItemsContext = { config, items: () => (opened ??= openLocalItems(config)) };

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
      markIfNew(
        { description: 'A un archivo para Excel o para otro programa', name: 'Exportar tus ítems', value: 'exportar' },
        'exportar-listas',
      ),
    ],
    (option) => withReadableBase(() => runItemsOption(context, option), UNREADABLE),
  );
}
