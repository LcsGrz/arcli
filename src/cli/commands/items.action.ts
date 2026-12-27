import type { Command } from 'commander';

import { addItem, editItem, type ItemInput, saveItemPrices } from '../../modules/items/item-actions';
import {
  itemDeleteConfirmationError,
  itemPricesChangedError,
  itemPricesConfirmationError,
} from '../../modules/items/item-errors';
import {
  itemPricesFingerprint,
  type ItemPricesPlan,
  type ItemPricesRequest,
  planItemPrices,
} from '../../modules/items/item-prices';
import { findItem, searchItems } from '../../modules/items/item-rules';
import type { ItemStore, StoredItem } from '../../modules/items/item-store';
import { itemsFile } from '../../modules/items/items.export';
import {
  formatItemAsText,
  formatItemListAsText,
  formatItemPricesPlanAsText,
  formatItemPricesSavedText,
  formatItemRemovalAsText,
  formatItemRemovedText,
  otherCurrenciesNote,
  otherCurrenciesText,
  serializeItemList,
  serializeItemPrices,
  serializeItemResult,
  serializeRemovedItem,
} from '../../modules/items/items.presenter';
import { writeCommandOutput } from '../command-output';
import { withConfigService } from '../config-service';
import { confirmUnless } from '../confirm-below';
import { exportWriter, formatExportedList, leftoverNotices } from '../export-file';
import type { ExportOptions } from '../export-options';
import { LOCAL_DATA_WARNINGS, writeClientWarnings } from '../interactive/clients-shared';
import { isInteractiveTerminal } from '../interactive-terminal';
import { type LocalSaved, openLocalItems } from '../local-clients';
import { writeLocalDataNoticesAfterJson } from '../local-records';
import { resolveOutputJson } from '../output-json';

import { type OptionValues, pickString } from './option-values';

/*
 * `arcli items`: los ítems guardados en esta computadora, sin ARCA. Los casos de uso están en src/modules/items y la
 * base, en src/cli/local-clients.ts: acá solo se leen los flags y se escribe la salida.
 */

interface ItemsContext {
  /** Si se puede preguntar: en una terminal y sin `--json`. */
  readonly canAsk: boolean;
  readonly items: LocalSaved<ItemStore>;
  readonly json: boolean;
}

/** La config y la salida; sin CUIT, `CONFIGURATION_ERROR` antes de tocar nada. */
function createContext(command: Command): ItemsContext {
  const config = withConfigService((service) => service.getConfig());
  const json = resolveOutputJson(command, config);

  return { canAsk: !json && isInteractiveTerminal(), items: openLocalItems(config, { quiet: json }), json };
}

/** Lo que sale después de guardar: los avisos de la base (la copia diaria que no se hizo) van en el JSON o en stderr. */
function writeSaved(
  { items, json }: ItemsContext,
  output: { readonly json: (warnings: readonly string[]) => object; readonly text: () => string },
): void {
  const warnings = items.takeBackupWarnings();

  writeCommandOutput(json, { json: () => output.json(warnings), text: output.text });

  if (!json) {
    writeClientWarnings(LOCAL_DATA_WARNINGS, warnings);
  }
}

const writeSavedItem = (context: ItemsContext, item: StoredItem): void =>
  writeSaved(context, {
    json: (warnings) => serializeItemResult(item, warnings),
    text: () => formatItemAsText(item, { saved: true }),
  });

const readItemInput = (options: OptionValues): ItemInput => ({
  alias: pickString(options.alias),
  codigo: pickString(options.codigo),
  descripcion: pickString(options.descripcion),
  moneda: pickString(options.moneda),
  precio: pickString(options.precio),
  unidad: pickString(options.unidad),
});

export async function listItems(text: string | undefined, options: ExportOptions, command: Command): Promise<void> {
  const exporting = exportWriter(options);
  const { items, json } = createContext(command);
  const found = searchItems(await items.store.list(), text);
  const file = exporting(itemsFile(found));

  writeCommandOutput(json, {
    json: () => serializeItemList(found),
    text: () =>
      file ? formatExportedList(file.path, found.length, ['ítem', 'ítems']) : formatItemListAsText(found, text),
  });
  await writeLocalDataNoticesAfterJson(leftoverNotices(file?.leftovers));
}

export async function viewItem(ref: string, command: Command): Promise<void> {
  const { items, json } = createContext(command);
  const item = findItem(await items.store.list(), ref);

  writeCommandOutput(json, { json: () => serializeItemResult(item), text: () => formatItemAsText(item) });
}

export async function addItemCommand(descripcion: string, options: OptionValues, command: Command): Promise<void> {
  const context = createContext(command);

  writeSavedItem(context, await addItem(context.items.store, { ...readItemInput(options), descripcion }));
}

export async function editItemCommand(ref: string, options: OptionValues, command: Command): Promise<void> {
  const context = createContext(command);
  const clear = [
    ...(options.sinAlias === true ? (['alias'] as const) : []),
    ...(options.sinCodigo === true ? (['codigo'] as const) : []),
  ];

  writeSavedItem(context, await editItem(context.items.store, ref, readItemInput(options), clear));
}

export async function removeItemCommand(ref: string, options: OptionValues, command: Command): Promise<void> {
  const context = createContext(command);
  const item = findItem(await context.items.store.list(), ref);

  await confirmUnless(
    { canAsk: context.canAsk, confirmed: options.confirmar === true },
    formatItemRemovalAsText(item),
    '¿Lo eliminamos?',
    'Sí, eliminar',
    'No, dejarlo',
    itemDeleteConfirmationError,
  );
  await context.items.store.remove(item.id);
  writeSaved(context, {
    json: (warnings) => serializeRemovedItem(item, warnings),
    text: () => formatItemRemovedText(item),
  });
}

type PricesInput = Pick<ItemPricesRequest, 'direction' | 'percentage' | 'refs'>;

const planPrices = async ({ items }: ItemsContext, request: PricesInput, options: OptionValues) =>
  planItemPrices(await items.store.list(), {
    ...request,
    currency: pickString(options.moneda),
    rounding: pickString(options.redondear),
  });

/** `shown`: la tabla ya se vio. `notes`: lo que se avisa en el JSON, además de lo que pasó en la base. */
async function savePrices(
  context: ItemsContext,
  plan: ItemPricesPlan,
  { notes, shown }: { readonly notes: readonly string[]; readonly shown: boolean },
): Promise<void> {
  const saved = await saveItemPrices(context.items.store, plan);

  writeSaved(context, {
    json: (warnings) => serializeItemPrices(plan, saved, [...notes, ...warnings]),
    text: () => formatItemPricesSavedText(plan, { shown }),
  });
}

/** `aumentar` y `reducir`: la tabla con antes y después, la pregunta y, con "Sí" o `--confirmar`, todos o ninguno. */
export async function changeItemPrices(request: PricesInput, options: OptionValues, command: Command): Promise<void> {
  const context = createContext(command);
  const confirmed = options.confirmar === true;
  const plan = await planPrices(context, request, options);

  await confirmUnless(
    { canAsk: context.canAsk, confirmed },
    formatItemPricesPlanAsText(plan),
    '¿Cambiamos los precios?',
    'Sí, cambiarlos',
    'No, dejarlos como están',
    itemPricesConfirmationError,
  );

  await savePrices(context, plan, { notes: otherCurrenciesNote(plan.otherCurrencies), shown: !confirmed });
}

/** Guarda los precios que ya se vieron y confirmaron en otra corrida: si el plan de ahora no da la misma huella, ninguno. */
export async function saveSeenItemPrices(
  fingerprint: string,
  request: PricesInput,
  options: OptionValues,
  command: Command,
): Promise<void> {
  const context = createContext(command);
  const plan = await planPrices(context, request, options);

  if (itemPricesFingerprint(plan) !== fingerprint) {
    throw itemPricesChangedError();
  }

  await savePrices(context, plan, { notes: otherCurrenciesText(plan.otherCurrencies), shown: true });
}
