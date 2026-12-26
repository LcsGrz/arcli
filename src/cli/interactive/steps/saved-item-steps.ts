import { AppError } from '../../../lib/errors/app-error';
import { joinWithAnd } from '../../../lib/text/join-with-and';
import { parseExchangeRateInput } from '../../../modules/interactive/amount-input';
import {
  itemInputOf,
  lineFromSaved,
  linkedToSaved,
  savedItemsFor,
  savedTwin,
} from '../../../modules/interactive/saved-item-lines';
import { BACK, type Back } from '../../../modules/interactive/wizard';
import { type ItemInput, itemInputProblem } from '../../../modules/items/item-actions';
import type { StoredItem } from '../../../modules/items/item-store';
import type { VoucherItemInput } from '../../../modules/vouchers/voucher-item';
import { noticePanel, writeTerminalOutput } from '../../../ui';
import { SAVED_ITEMS_HELP, savedItemRows } from '../item-rows';
import { chooseFromFilterList, type FilterListRow } from '../prompts';

import { askItem, type ItemMode, itemsCount, type ItemsKit, type TypedItem } from './items-kit';

/*
 * Los ítems guardados en la carga: elegir uno de la lista (y poner solo la cantidad) y guardar, desde su fila, uno
 * escrito.
 */

/** Un ítem guardado ya elegido: solo se pregunta la cantidad. */
async function askQuantity<T extends VoucherItemInput>(
  kit: ItemsKit<T>,
  { line, mode, position, typed }: { line: T; mode: ItemMode; position: number; typed: TypedItem },
): Promise<Back | T> {
  const [, ask] = kit.questions;
  const answer = await ask?.({ mode, position, typed });

  return answer === BACK ? BACK : { ...line, quantity: parseExchangeRateInput(typed.quantity ?? '') ?? line.quantity };
}

type ItemPick = { readonly kind: 'done' | 'other' } | { readonly kind: 'saved'; readonly item: StoredItem };

/** La primera pantalla de un ítem con guardados: la lista con búsqueda, con "Otro ítem" para escribir uno. */
function askSavedItem(
  position: number,
  { done, hidden, marked, shown }: { done: boolean; hidden: number; marked?: string; shown: readonly StoredItem[] },
): Promise<Back | ItemPick> {
  const rows: Array<FilterListRow<ItemPick>> = [
    // Solo con el filtro vacío: lo escrito busca un ítem, no terminar.
    ...(done ? [{ label: 'Listo, no agregar más', unfilteredOnly: true, value: { kind: 'done' as const } }] : []),
    ...savedItemRows(shown).map((row) => ({ ...row, value: { item: row.value, kind: 'saved' as const } })),
    { label: 'Otro ítem', pinned: true, value: { kind: 'other' as const } },
  ];
  const others =
    hidden === 0
      ? '' // En su línea: junto a la ayuda no entra en 80 columnas.
      : `\nNo se ${hidden === 1 ? 'muestra 1 ítem' : `muestran ${itemsCount(hidden)}`} en otra moneda.`;

  return chooseFromFilterList<ItemPick>(`Ítem ${position}:`, rows, {
    defaultValue: rows.find((row) => row.value.kind === 'saved' && row.value.item.id === marked)?.value,
    help: `${SAVED_ITEMS_HELP}${others}`,
  });
}

/**
 * Un ítem de la carga. Con guardados en la moneda del comprobante, primero se elige: uno guardado (solo la cantidad) u
 * "Otro ítem" (las preguntas de siempre). Volver desde la cantidad o desde la descripción lleva a la lista.
 */
export async function askLoadedItem<T extends VoucherItemInput>(
  kit: ItemsKit<T>,
  { existing, position }: { readonly existing?: T; readonly position: number },
  startAt: number,
): Promise<Back | T | 'done'> {
  const stored = (await kit.saved?.list()) ?? [];
  const { hidden, shown } = savedItemsFor(stored, kit.currency);
  const newMode: ItemMode = position === 0 ? 'first' : 'more';

  if (shown.length === 0) {
    return askItem(kit, { mode: existing ? 'edit' : newMode, position: position + 1, start: existing }, startAt);
  }

  // El que está tal como se eligió de la lista: se le vuelve a preguntar solo la cantidad.
  const chosen =
    existing?.savedItem?.storedPrice && shown.some(({ id }) => id === existing.savedItem?.id) ? existing : undefined;
  const written = chosen ? undefined : existing;
  let picked = chosen;
  let screen: 'lista' | 'cantidad' | 'preguntas' = chosen ? 'cantidad' : written ? 'preguntas' : 'lista';
  let from = startAt;

  for (;;) {
    if (screen === 'preguntas') {
      const mode = written ? 'edit' : newMode;
      const answer = await askItem(kit, { mode, position: position + 1, start: written }, written ? from : 0);

      if (answer !== BACK) {
        return answer;
      }
    } else if (screen === 'cantidad' && picked) {
      const isExisting = picked === existing;
      const answer = await askQuantity(kit, {
        line: picked,
        mode: isExisting ? 'edit' : newMode,
        position: position + 1,
        typed: isExisting ? kit.typedOf(picked) : { description: picked.description },
      });

      if (answer !== BACK) {
        return answer;
      }
    } else {
      const choice = await askSavedItem(position + 1, {
        done: !existing && position > 0,
        hidden,
        marked: picked?.savedItem?.id,
        shown,
      });

      if (choice === BACK) {
        return BACK;
      }

      if (choice.kind === 'done') {
        return 'done';
      }

      if (choice.kind === 'saved') {
        const { id } = choice.item;

        picked = chosen?.savedItem?.id === id ? chosen : kit.fromSaved(lineFromSaved(choice.item, stored));
        screen = 'cantidad';
      } else {
        screen = 'preguntas';
        from = 0;
      }

      continue;
    }

    screen = 'lista';
  }
}

/** Lo que se guardaría de un renglón escrito, o por qué no. Uno ya guardado, nada. */
export function itemToSave<T extends VoucherItemInput>(
  kit: ItemsKit<T>,
  item: T,
): { readonly input?: ItemInput; readonly problem?: string } | undefined {
  const unit = kit.unitToSave(item);

  if (item.savedItem || unit === undefined) {
    return undefined;
  }

  const input = itemInputOf(item, { currency: kit.currency, unit });
  const problem = itemInputProblem(input);

  return problem === true ? { input } : { problem };
}

/**
 * Guarda los renglones marcados con G, sin preguntar nada, y los deja vinculados. Uno que ya está (misma descripción y
 * moneda) no se crea de nuevo ni se cambia: se avisa, y queda vinculado solo si dice lo mismo. Si no se puede guardar,
 * avisa y sigue.
 */
export async function saveMarked<T extends VoucherItemInput>(
  kit: ItemsKit<T>,
  items: readonly T[],
  positions: readonly number[],
): Promise<T[]> {
  const list = [...items];
  const { currency, saved } = kit;
  const names: string[] = [];
  // Dos renglones iguales marcados juntos: el segundo es el recién guardado, sin aviso.
  const created = new Set<string>();
  const kept = new Set<string>();

  for (const index of saved ? positions : []) {
    const item = list[index];
    const toSave = item && itemToSave(kit, item);
    const unit = item && kit.unitToSave(item);

    if (!saved || !item || !toSave || unit === undefined) {
      continue;
    }

    let problem = toSave.problem;

    if (toSave.input) {
      try {
        const twin = savedTwin(await saved.list(), item, { currency, unit });
        const entry = twin?.item ?? (await saved.add(toSave.input));

        if (!twin) {
          names.push(`"${entry.descripcion}"`);
          created.add(entry.id);
        } else if (!created.has(entry.id)) {
          const differs = twin.same ? '' : ', con otros datos: no lo cambié';

          kept.add(`Ya tenés "${entry.descripcion}" en tus ítems${differs}.`);
        }

        if (!twin || twin.same) {
          list[index] = linkedToSaved(item, entry, {
            fromSaved: kit.fromSaved,
            stored: await saved.list(),
            unitKey: kit.unitKey,
          });
        }
      } catch (error) {
        if (!(error instanceof AppError)) {
          throw error;
        }

        problem = error.message;
      }
    }

    if (problem !== undefined) {
      writeTerminalOutput(noticePanel(`No se guardó "${item.description}": ${problem}`, 'warning'));
    }
  }

  for (const notice of kept) {
    writeTerminalOutput(noticePanel(notice, 'warning'));
  }

  if (names.length > 0) {
    writeTerminalOutput(noticePanel(`Guardaste ${joinWithAnd(names)} en tus ítems.`, 'success'));
  }

  return list;
}
