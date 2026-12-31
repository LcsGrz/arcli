import { z } from 'zod';

import {
  formatArgentineAmount,
  formatArgentineAmountInput,
  formatArgentinePercentage,
} from '../../lib/numbers/argentine-amount';
import { PDF_DESCRIPTION_MAX } from '../../modules/billing/pdf-description';
import { formatMoneyLabel } from '../../modules/catalog/labels';
import {
  CLEARABLE_ITEM_FIELDS,
  type ItemInput,
  parseItemChanges,
  parseNewItem,
} from '../../modules/items/item-actions';
import { itemAliasTakenError } from '../../modules/items/item-errors';
import {
  itemPricesFingerprint,
  type ItemPricesPlan,
  planItemPrices,
  type PriceDirection,
} from '../../modules/items/item-prices';
import { findItem, isAliasTaken, itemName, normalizeItem, withoutItemMark } from '../../modules/items/item-rules';
import type { ItemData, StoredItem } from '../../modules/items/item-store';
import {
  formatItemPrice,
  itemCountText,
  itemFromSerialized,
  itemPriceTexts,
  itemTexts,
  otherCurrenciesText,
  sameNameNote,
  type serializeItemList,
} from '../../modules/items/items.presenter';
import { applyChanges, savedChangeTexts } from '../../modules/local-data/saved-changes';
import { joinParts } from '../../modules/pending/pendings.presenter';
import { SAVE_SEEN_PRICES_COMMAND } from '../commands/items.command';

import { changeSummary } from './mcp-summary';
import {
  type ConfirmedTool,
  defineConfirmedTool,
  defineTool,
  editedRows,
  lineText,
  ownJson,
  type ReadArcli,
  row,
  WHO_CONFIRMS,
} from './mcp-tool';
import { fields, listOf, texts } from './shown-fields';

/*
 * Los ítems guardados (`arcli items`): verlos, agregar, editar y cambiar precios. Son los mismos en los dos entornos.
 * Eliminar queda para ARCLI, como con los clientes. Usarlos en un comprobante está en mcp-voucher-tools.ts.
 */

/** Los ítems guardados, para mirarlos acá. */
export const readSavedItems = async (read: ReadArcli): Promise<readonly StoredItem[]> =>
  (await read({ args: ['items', '--json'], shown: ownJson<ReturnType<typeof serializeItemList>>() })).items.map(
    itemFromSerialized,
  );

/** Cómo se nombra uno: una descripción entera también vale. */
export const itemRef = lineText(PDF_DESCRIPTION_MAX);

const item = fields('alias', 'codigo', 'descripcion', 'id', 'moneda', 'precio', 'unidad');

export const listItems = defineTool({
  // Con la `@`, que ahí no cuenta, un texto como "ver" no es el subcomando.
  command: ({ texto }) => ({
    args: ['items', ...(texto === undefined ? [] : [`@${withoutItemMark(texto)}`])],
    shown: z.object({ items: listOf(item) }),
  }),
  description:
    'Lo que la persona vende siempre, guardado en esta computadora: descripción, alias, precio final (con IVA incluido) por unidad, moneda (código de ARCA: PES es pesos, DOL es dólares) y código. Son los mismos en los dos entornos. Primero, los últimos usados.',
  input: {
    texto: lineText(100).optional().describe('Solo los que lo tienen en la descripción, el alias o el código.'),
  },
  name: 'items',
  title: 'Ítems guardados',
});

// --- Agregar y editar -------------------------------------------------------------------------------------------------

const ITEM_FIELDS = ['alias', 'codigo', 'descripcion', 'moneda', 'precio', 'unidad'] as const satisfies ReadonlyArray<
  keyof ItemInput
>;

/** Cada dato va en el flag de su nombre. */
const itemFlags = (input: ItemInput): string[] =>
  ITEM_FIELDS.flatMap((field) => (input[field] === undefined ? [] : [`--${field}`, input[field]]));

const itemInput = {
  alias: lineText(100).optional().describe('Un nombre corto para encontrarlo, como `remera`.'),
  codigo: lineText(50).optional().describe('El código del producto, para el PDF.'),
  descripcion: itemRef.describe('Cómo sale en el comprobante.'),
  moneda: lineText(10).optional().describe('La del precio: ARS, USD… Sin indicarla, pesos.'),
  precio: z.number().describe('El precio final, con IVA incluido, por unidad.'),
  unidad: lineText(50).optional().describe('Por qué unidad es el precio: kg, hora… Sin indicarla, unidad.'),
};

const itemResult = item.extend({ avisos: texts }).transform((saved) => ({ guardado: true, ...saved }));

const itemCall = (command: readonly string[]) => ({
  command,
  save: { args: [...command, '--json'], shown: itemResult },
});

/** El precio como se escribe en un flag. */
const priceText = (price: number | undefined) => (price === undefined ? undefined : formatArgentineAmountInput(price));

/** Un alias que ya tiene otro se avisa antes de preguntar. */
function rejectTakenAlias({ alias }: ItemData, others: readonly StoredItem[]): void {
  if (alias !== undefined && isAliasTaken(others, alias)) {
    throw itemAliasTakenError();
  }
}

const addItem = defineConfirmedTool({
  description: `Guarda en esta computadora un ítem que la persona vende siempre, con su precio. ${WHO_CONFIRMS}Si no dijo el precio, preguntáselo. Si ya está en \`items\`, se cambia con \`editar_item\`: no agregues otro.`,
  input: itemInput,
  name: 'agregar_item',
  review: async ({ descripcion, precio, ...rest }, read) => {
    const input = { ...rest, precio: priceText(precio) };
    const data = parseNewItem({ ...input, descripcion });

    const items = await readSavedItems(read);

    rejectTakenAlias(data, items);

    const notes = sameNameNote(items, data.descripcion);

    return {
      ...itemCall(['items', 'agregar', descripcion, ...itemFlags(input)]),
      notes,
      question: `¿Guardamos este ítem a ${formatItemPrice(data)}?`,
      rows: itemTexts(data).flatMap(([dato, text]) => row(dato, text)),
      summary: [
        `Descripción: ${data.descripcion}`,
        joinParts([...notes, data.alias && `Alias: ${data.alias}`, data.codigo && `Código: ${data.codigo}`]),
      ].filter(Boolean),
    };
  },
  title: 'Agregar un ítem',
});

const editItem = defineConfirmedTool({
  description: `Cambia o vacía datos de un ítem guardado; lo que no se pasa queda como está. ${WHO_CONFIRMS}Lo ya emitido no cambia.`,
  input: {
    ...itemInput,
    descripcion: itemInput.descripcion.optional(),
    item: itemRef.describe('Cuál: su alias, su descripción entera o su id.'),
    moneda: itemInput.moneda.describe('La del precio: ARS, USD… El precio no se convierte.'),
    precio: itemInput.precio.optional(),
    unidad: itemInput.unidad.describe('Por qué unidad es el precio: kg, hora…'),
    vaciar: z.array(z.enum(CLEARABLE_ITEM_FIELDS)).min(1).optional().describe('Los datos que quedan vacíos.'),
  },
  name: 'editar_item',
  review: async ({ item: ref, precio, vaciar: clear = [], ...rest }, read) => {
    const input = { ...rest, precio: priceText(precio) };
    const changes = parseItemChanges(input, clear);
    const items = await readSavedItems(read);
    const saved = findItem(items, ref);
    const next = normalizeItem(applyChanges<ItemData>(saved, changes));
    const changed = savedChangeTexts<ItemData>(saved, next, itemTexts);

    if (changed.length === 0) {
      return { nothing: { guardado: false, mensaje: 'No cambia nada: esos datos ya están así.' } };
    }

    const rows = editedRows(changed);

    rejectTakenAlias(
      next,
      items.filter(({ id }) => id !== saved.id),
    );

    return {
      // Por su id: es el mismo aunque cambie el alias.
      ...itemCall(['items', 'editar', saved.id, ...itemFlags(input), ...clear.map((field) => `--sin-${field}`)]),
      question: `¿Cambiamos estos datos de ${itemName(saved)}?`,
      rows,
      summary: changeSummary(rows),
      version: saved.updatedAt,
    };
  },
  title: 'Editar un ítem',
});

// --- Precios ----------------------------------------------------------------------------------------------------------

const PRICES_QUESTION: Readonly<Record<PriceDirection, string>> = { aumentar: 'Aumentamos', reducir: 'Reducimos' };

/** A cuánto se redondea; vacío, si no se pidió. Con ítems de varias monedas, sin decir cuál. */
function roundingText({ changes, rounding }: ItemPricesPlan): string {
  const [currency, ...others] = new Set(changes.map(({ item: { moneda } }) => moneda));

  if (rounding === undefined) {
    return '';
  }

  return others.length === 0 ? formatMoneyLabel(rounding, currency) : formatArgentineAmount(rounding);
}

const pricesResult = fields('porcentaje', 'redondeo')
  .extend({ avisos: texts, items: listOf(item.extend(fields('precioAnterior').shape)) })
  .transform((saved) => ({ guardado: true, ...saved }));

const changePrices = defineConfirmedTool({
  description: `Aumenta o reduce en un porcentaje los precios de los ítems guardados, todos juntos o ninguno. Sin \`items\`, cambian todos los que están en pesos, o en la moneda de \`moneda\`. ${WHO_CONFIRMS}Lo ya emitido no cambia.`,
  input: {
    items: z.array(itemRef).min(1).optional().describe('Cuáles: alias, descripción entera o id. No va con `moneda`.'),
    moneda: lineText(10).optional().describe('Sin `items`, los de esta moneda: ARS, USD… Sin indicarla, pesos.'),
    porcentaje: z.number().describe('Cuánto: 10 o 8.3. Mayor a 0 y, para reducir, menor a 100.'),
    redondear: z.number().optional().describe('Lleva cada precio al múltiplo más cercano: 100, 1000… Solo si lo pide.'),
    sentido: z.enum(['aumentar', 'reducir']),
  },
  name: 'cambiar_precios',
  review: async ({ items: refs = [], moneda, porcentaje, redondear, sentido: direction }, read) => {
    const percentage = formatArgentineAmountInput(porcentaje);
    const rounding = priceText(redondear);
    const plan = planItemPrices(await readSavedItems(read), {
      currency: moneda,
      direction,
      percentage,
      refs,
      rounding,
    });
    const fingerprint = itemPricesFingerprint(plan);
    const otherCurrencies = otherCurrenciesText(plan.otherCurrencies);
    const roundingTo = roundingText(plan);
    const rows = itemPriceTexts(plan);
    const request = [
      ...[direction, percentage, ...refs],
      ...(moneda === undefined ? [] : ['--moneda', moneda]),
      ...(rounding === undefined ? [] : ['--redondear', rounding]),
    ];

    return {
      command: ['items', ...request],
      notes: [...otherCurrencies, ...(roundingTo ? [`Cada precio va al múltiplo de ${roundingTo} más cercano.`] : [])],
      question: `¿${PRICES_QUESTION[direction]} ${formatArgentinePercentage(plan.percentage)} el precio de ${itemCountText(rows.length)}${roundingTo && `, redondeado a ${roundingTo}`}?`,
      rows,
      // Con la huella de lo que se mostró: si un precio cambia antes de guardar, no se guarda ninguno.
      save: { args: ['items', SAVE_SEEN_PRICES_COMMAND, fingerprint, ...request, '--json'], shown: pricesResult },
      seeAll: 'comando',
      summary: changeSummary(rows, otherCurrencies),
      version: fingerprint,
    };
  },
  title: 'Aumentar o reducir precios',
});

export const ITEM_WRITE_TOOLS: readonly ConfirmedTool[] = [addItem, editItem, changePrices];
