import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatArgentinePercentage } from '../../lib/numbers/argentine-amount';
import { joinWithAnd } from '../../lib/text/join-with-and';
import {
  attentionPanel,
  formatTableRows,
  listingPanel,
  noticePanel,
  savedRecordLines,
  sheetPanel,
} from '../../ui/components';
import { panelContentWidth, renderKeyValueRows, resolveKeyValueLabelWidth } from '../../ui/primitives';
import { formatCurrencyLabel, formatMoneyLabel } from '../catalog/labels';
import { DEFAULT_UNIT } from '../catalog/units';
import { SAVED_REMOVAL_NOTE } from '../local-data/local-save.presenter';
import type { SavedChangeText, SavedText } from '../local-data/saved-changes';

import type { ItemPriceChange, ItemPricesPlan } from './item-prices';
import { itemName, itemsNamed, withoutItemMark } from './item-rules';
import type { ItemData, StoredItem } from './item-store';

/** Cómo se ven los ítems guardados: el `Item` del `--json` y los textos de `arcli items` y sus subcomandos. */

/** El `Item` del `--json`: todas las claves siempre, lo vacío en `null`. */
export interface SerializedItem {
  readonly actualizadoEl: string;
  readonly alias: string | null;
  readonly codigo: string | null;
  readonly creadoEl: string;
  readonly descripcion: string;
  readonly id: string;
  readonly moneda: string;
  readonly precio: number;
  readonly ultimoUsoEl: string | null;
  readonly unidad: string;
}

function serializeItem(item: StoredItem): SerializedItem {
  return {
    actualizadoEl: item.updatedAt,
    alias: item.alias ?? null,
    codigo: item.codigo ?? null,
    creadoEl: item.createdAt,
    descripcion: item.descripcion,
    id: item.id,
    moneda: item.moneda,
    precio: item.precio,
    ultimoUsoEl: item.lastUsedAt ?? null,
    unidad: item.unidad,
  };
}

/** Un ítem guardado desde su `--json`. Al revés de `serializeItem`. */
export const itemFromSerialized = (item: SerializedItem): StoredItem => ({
  createdAt: item.creadoEl,
  descripcion: item.descripcion,
  id: item.id,
  moneda: item.moneda,
  precio: item.precio,
  unidad: item.unidad,
  updatedAt: item.actualizadoEl,
  ...(item.alias === null ? {} : { alias: item.alias }),
  ...(item.codigo === null ? {} : { codigo: item.codigo }),
  ...(item.ultimoUsoEl === null ? {} : { lastUsedAt: item.ultimoUsoEl }),
});

/** `arcli items --json`: en el orden recibido (el store ya ordena). */
export const serializeItemList = (items: readonly StoredItem[]): { readonly items: readonly SerializedItem[] } => ({
  items: items.map(serializeItem),
});

/** `ver`, `agregar` y `editar --json`: el `Item` y `avisos`, siempre. */
export const serializeItemResult = (
  item: StoredItem,
  warnings: readonly string[] = [],
): SerializedItem & { readonly avisos: readonly string[] } => ({ ...serializeItem(item), avisos: warnings });

/** `eliminar --json`: cuál era y `avisos`, siempre. */
export const serializeRemovedItem = (
  { alias, descripcion, id }: StoredItem,
  warnings: readonly string[],
): {
  readonly avisos: readonly string[];
  readonly eliminado: Pick<SerializedItem, 'alias' | 'descripcion' | 'id'>;
} => ({
  avisos: warnings,
  eliminado: { alias: alias ?? null, descripcion, id },
});

/** `aumentar` y `reducir --json`: cada `Item` elegido con el precio de antes; si es igual a `precio`, no cambió. */
export const serializeItemPrices = (
  { changes, percentage, rounding }: ItemPricesPlan,
  saved: readonly StoredItem[],
  warnings: readonly string[],
): {
  readonly avisos: readonly string[];
  readonly items: ReadonlyArray<SerializedItem & { readonly precioAnterior: number | undefined }>;
  readonly porcentaje: number;
  readonly redondeo: number | null;
} => ({
  avisos: warnings,
  items: saved.map((item, index) => ({ ...serializeItem(item), precioAnterior: changes[index]?.item.precio })),
  porcentaje: percentage,
  redondeo: rounding ?? null,
});

/** `$ 15.000`, sin la unidad. */
const priceOnly = ({ moneda, precio }: ItemData): string => formatMoneyLabel(precio, moneda);

/** `$ 15.000`, o `$ 1.200 por kg` si no va por unidad. */
export const formatItemPrice = (item: ItemData): string =>
  `${priceOnly(item)}${item.unidad === DEFAULT_UNIT ? '' : ` por ${item.unidad}`}`;

/** `1 ítem`, `8 ítems`. */
export const itemCountText = (count: number): string => (count === 1 ? '1 ítem' : `${count} ítems`);

/** `arcli items [texto]`. Sin ninguno, cómo agregar el primero; con un texto sin resultados, cuál no encontró. */
export function formatItemListAsText(items: readonly StoredItem[], filter?: string): string {
  const searched = withoutItemMark(filter ?? '') || undefined;

  if (items.length === 0) {
    return noticePanel(
      searched === undefined
        ? 'Todavía no guardaste ítems. Agregá uno con `arcli items agregar "Remera lisa" --precio 15000`.'
        : `Ningún ítem guardado coincide con "${searched}". Mirá todos con \`arcli items\`.`,
      'muted',
    );
  }

  const lines = savedRecordLines(
    items.map((item) => ({
      alias: item.alias,
      aside: formatItemPrice(item),
      detail: [item.codigo && `código ${item.codigo}`],
      lastUsedAt: item.lastUsedAt,
      name: item.descripcion,
    })),
    searched,
  );

  return listingPanel('Ítems', lines, {
    legend: [searched === undefined ? itemCountText(items.length) : `${itemCountText(items.length)} con "${searched}"`],
  });
}

/** Los datos de un ítem, como se leen, sin la descripción. */
const itemDetailTexts = (item: ItemData): readonly SavedText[] => [
  ['Precio', priceOnly(item)],
  ['Unidad', item.unidad],
  ['Moneda', formatCurrencyLabel(item.moneda)],
  ['Alias', item.alias],
  ['Código', item.codigo],
];

/** Todos los datos de un ítem, como se leen: siempre los mismos, en el mismo orden. */
export const itemTexts = (item: ItemData): readonly SavedText[] => [
  ['Descripción', item.descripcion],
  ...itemDetailTexts(item),
];

/** La ficha de `ver`, `agregar` y `editar`. `saved`: el pie verde, así se lee que quedó guardado. */
export function formatItemAsText(item: StoredItem, { saved = false }: { readonly saved?: boolean } = {}): string {
  const rows = [
    ...itemDetailTexts(item),
    ['Último uso', item.lastUsedAt && formatArgentineDate(item.lastUsedAt)],
  ].filter((row): row is [string, string] => Boolean(row[1]));

  return sheetPanel(
    item.descripcion,
    renderKeyValueRows(rows, { labelWidth: resolveKeyValueLabelWidth('standard', rows) }),
    saved ? { footer: 'GUARDADO', footerTone: 'success' } : undefined,
  );
}

/** Qué pasa al eliminar. */
export const formatItemRemovalNotice = ({ descripcion }: StoredItem): string =>
  attentionPanel('Eliminar ítem', `Se elimina ${descripcion} de esta computadora. ${SAVED_REMOVAL_NOTE}`);

/** Antes de eliminar (la pregunta la hace quien llama): la ficha y qué pasa. */
export const formatItemRemovalAsText = (item: StoredItem): string =>
  [formatItemAsText(item), formatItemRemovalNotice(item)].join('\n\n');

export const formatItemRemovedText = ({ descripcion }: StoredItem): string =>
  noticePanel(`Se eliminó ${descripcion}.`, 'success');

/** Los que quedan igual por ser de otra moneda; ninguno, nada. Sin nombrar flags: también lo lee quien usa la IA. */
export function otherCurrenciesText(otherCurrencies: ItemPricesPlan['otherCurrencies']): string[] {
  if (otherCurrencies.length === 0) {
    return [];
  }

  const total = otherCurrencies.reduce((sum, { count }) => sum + count, 0);
  const listed = joinWithAnd(otherCurrencies.map(({ count, currency }) => `${count} en ${currency}`));

  return [`${total === 1 ? 'No cambia' : 'No cambian'} ${itemCountText(total)} de otra moneda (${listed}).`];
}

/** `otherCurrenciesText` para los comandos: con el flag que elige la moneda. */
export const otherCurrenciesNote = (otherCurrencies: ItemPricesPlan['otherCurrencies']): string[] =>
  otherCurrenciesText(otherCurrencies).map((text) => `${text} La moneda se elige con \`--moneda\`.`);

/** Los guardados con esa misma descripción y su precio, antes de agregar otro; ninguno, nada. */
export function sameNameNote(items: readonly StoredItem[], description: string): string[] {
  const same = itemsNamed(items, description);

  return same.length === 0
    ? []
    : [
        `Ya tenés ${same.length === 1 ? 'uno que se llama' : `${same.length} que se llaman`} igual, a ${joinWithAnd(same.map(formatItemPrice))}.`,
      ];
}

/** El precio nuevo, o que no cambia. */
const newPriceText = ({ item, newPrice }: ItemPriceChange, format: (item: ItemData) => string): string =>
  newPrice === item.precio ? 'sin cambios' : format({ ...item, precio: newPrice });

/** Cada ítem con el precio de antes y el nuevo, para mostrarlos sin la tabla. */
export const itemPriceTexts = ({ changes }: ItemPricesPlan): ReadonlyArray<Required<SavedChangeText>> =>
  changes.map((change) => ({
    ahora: newPriceText(change, formatItemPrice),
    antes: formatItemPrice(change.item),
    dato: itemName(change.item),
  }));

/** Cada ítem con el precio de antes y el nuevo. La descripción se recorta si no entra. */
function priceTable(changes: readonly ItemPriceChange[]): string[] {
  const hasAlias = changes.some(({ item }) => item.alias !== undefined);
  const { header, rows } = formatTableRows(
    [hasAlias ? 'Alias' : '', 'Ítem', 'Antes', 'Ahora'],
    changes.map((change) => [
      change.item.alias ?? '',
      change.item.descripcion,
      priceOnly(change.item),
      newPriceText(change, priceOnly),
    ]),
    { align: ['start', 'start', 'end', 'end'], shrink: 1, width: panelContentWidth('wide') },
  );

  return [header, ...rows];
}

/** `Aumentar 8,3%`. */
function pricesTitle({ direction, percentage }: ItemPricesPlan): string {
  return `${direction === 'aumentar' ? 'Aumentar' : 'Reducir'} ${formatArgentinePercentage(percentage)}`;
}

/** Antes de cambiar los precios (la pregunta la hace quien llama). */
export function formatItemPricesPlanAsText(
  plan: ItemPricesPlan,
  /** Lo que se dice de los de otra moneda. */
  otherCurrencies = otherCurrenciesNote(plan.otherCurrencies),
): string {
  const notes = [...otherCurrencies, 'Lo emitido no cambia.'];

  return attentionPanel(pricesTitle(plan), [...priceTable(plan.changes), '', ...notes]);
}

/** Los precios ya guardados; los que quedaron igual no se cuentan. `shown`: la tabla se acaba de ver al confirmar, alcanza con decir cuántos. */
export function formatItemPricesSavedText(plan: ItemPricesPlan, { shown }: { readonly shown: boolean }): string {
  const { length } = plan.changes.filter(({ item, newPrice }) => newPrice !== item.precio);
  const done = length === 1 ? 'Se guardó 1 precio nuevo.' : `Se guardaron ${length} precios nuevos.`;

  return shown
    ? noticePanel(done, 'success')
    : listingPanel(pricesTitle(plan), priceTable(plan.changes), {
        legend: [done, ...otherCurrenciesNote(plan.otherCurrencies)],
      });
}
