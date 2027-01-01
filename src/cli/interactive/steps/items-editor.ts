import { DEFAULT_CURRENCY_CODE } from '../../../modules/catalog/currency-defaults';
import { formatMoneyLabel, formatNumericLabel } from '../../../modules/catalog/labels';
import { applyItemEdits, type RowEdits } from '../../../modules/interactive/row-marks';
import { otherCurrencyPriceProblem } from '../../../modules/interactive/saved-item-lines';
import { amountCurrencyCode } from '../../../modules/interactive/steps/amount';
import { BACK, type Back, type StepMemo } from '../../../modules/interactive/wizard';
import type { VoucherItemInput } from '../../../modules/vouchers/voucher-item';
import { noticePanel, withIcon, writeTerminalOutput } from '../../../ui';
import { actionChoice } from '../action-choice';
import { chooseStep, editRowsStep } from '../prompts';

import { askItem, itemsCount, type ItemsKit } from './items-kit';
import { askLoadedItem, itemToSave, saveMarked } from './saved-item-steps';

export { itemsCount } from './items-kit';

/*
 * La carga y la edición de ítems del asistente, igual en A, B, C y E: pregunta por pregunta el primero y los siguientes
 * hasta Enter vacío, el total con sus opciones y la lista con acciones por fila. Lo propio de cada uno (las preguntas,
 * las reglas y cómo se ve una fila) lo pone su `ItemsKit` (`items-kit`).
 */

interface LoadOptions<T extends VoucherItemInput> {
  /** Qué ítem se pregunta primero: por defecto, uno nuevo después de `items`. */
  readonly from?: number;
  /** Desde qué pregunta de ese ítem; al volver desde el siguiente, la última. */
  readonly startAt?: number;
  /**
   * Volver desde la descripción de un ítem lleva a la última pregunta del anterior, que se vuelve a preguntar con lo que
   * tenía; desde el primero, BACK. Sin esto, cualquier Volver desde una descripción devuelve BACK (al agregar desde el
   * editor).
   */
  readonly stepBack: boolean;
  /** Recibe la lista cada vez que cambia: nada de lo cargado se pierde al volver. */
  readonly onChange?: (items: readonly T[]) => void;
}

/**
 * La carga de ítems: el primero con valores por defecto y los siguientes hasta Enter vacío en "Descripción del ítem N
 * (Enter para terminar)". Un ítem ya cargado al que se vuelve se pregunta con lo que tenía.
 */
async function loadItems<T extends VoucherItemInput>(
  kit: ItemsKit<T>,
  items: readonly T[],
  options: LoadOptions<T>,
): Promise<Back | T[]> {
  const loaded = [...items];
  let position = options.from ?? loaded.length;
  let startAt = options.startAt ?? 0;

  for (;;) {
    const item = await askLoadedItem(kit, { existing: loaded[position], position }, startAt);

    startAt = 0;

    if (item === BACK) {
      if (!options.stepBack || position === 0) {
        return BACK;
      }

      position -= 1;
      startAt = kit.questions.length - 1;
      continue;
    }

    if (item === 'done') {
      return loaded;
    }

    loaded[position] = item;
    options.onChange?.(loaded);
    position += 1;
  }
}

/**
 * Lo marcado en el editor, aplicado: se borran los rojos, se vuelve a preguntar cada uno marcado para modificar
 * (arrancando con sus valores) y, si se eligió, se agregan nuevos. Esc en cualquier pregunta deja todo como estaba.
 */
async function applyEdits<T extends VoucherItemInput>(
  kit: ItemsKit<T>,
  items: readonly T[],
  edits: RowEdits,
): Promise<Back | T[]> {
  const applied = applyItemEdits(items, edits);
  const next = [...applied.items];

  for (const index of applied.edit) {
    const item = await askItem(kit, { mode: 'edit', position: index + 1, start: next[index] });

    if (item === BACK || item === 'done') {
      return BACK;
    }

    next[index] = item;
  }

  const loaded = edits.add ? await loadItems(kit, next, { stepBack: false }) : next;

  // Se guarda al final: si se volvió a mitad de camino, no queda guardado nada de lo marcado.
  return loaded === BACK ? BACK : saveMarked(kit, loaded, applied.save ?? []);
}

type TotalChoice = 'confirmar' | 'modificar' | 'monto';

/** El total con sus opciones: confirmarlo, modificar los ítems o escribir un monto. Si no se puede, dice por qué. */
function askTotal<T extends VoucherItemInput>(kit: ItemsKit<T>, items: readonly T[]): Promise<Back | TotalChoice> {
  const valid = otherCurrencyPriceProblem(items, kit.currency) ?? kit.totalProblem(items);

  return chooseStep<TotalChoice>(
    `Importe total de ${kit.voucher}: ${formatMoneyLabel(kit.total(items), kit.currency)} (${itemsCount(items.length)})`,
    [
      actionChoice('check', 'Confirmar', 'confirmar' as const, { disabled: valid === true ? false : valid }),
      actionChoice('edit', 'Modificar los ítems', 'modificar' as const, {
        description: kit.saved ? 'Modificar, borrar, agregar o guardar ítems' : 'Modificar, borrar o agregar ítems',
      }),
      ...(kit.amountChoice
        ? [
            actionChoice('edit', 'Escribir el monto, sin ítems', 'monto' as const, {
              description: 'Se descartan los ítems cargados',
            }),
          ]
        : []),
    ],
    valid === true ? 'confirmar' : 'modificar',
  );
}

/** "Ítems de la factura de exportación E (2): modificá o eliminá ítems, o presioná Enter para continuar". */
function editorTitle(voucher: string, count: number): string {
  return `Ítems de ${voucher} (${formatNumericLabel(count)}): modificá o eliminá ítems, o presioná Enter para continuar`;
}

/** Lo que guarda el memo: la última lista y la moneda de sus precios. */
interface ItemsMemo<T> {
  readonly currency: string;
  readonly items: readonly T[];
}

/** "pesos" o el código ISO ("USD"), como lo nombra el aviso de la moneda. */
function currencyName(currency: string): string {
  const code = amountCurrencyCode(currency);

  return code === DEFAULT_CURRENCY_CODE ? 'pesos' : code;
}

const EDITOR_OPTIONS = { addLabel: withIcon('add', 'Agregar ítem'), minRows: 1 };

interface EditItemsOptions<T> {
  /** Donde queda la última lista, terminada o a medias: al volver se arranca con ella. */
  readonly memo: StepMemo;
  /** La lista con la que arranca si el memo no tiene una: la ya respondida o la copiada. */
  readonly start: readonly T[];
  /** El aviso de la moneda ya lo dio el control final. */
  readonly quietCurrency?: boolean;
}

/**
 * Los ítems y su total: si no hay ninguno, pregunta el primero y los siguientes hasta Enter vacío. Después muestra el
 * total: confirmarlo, modificar los ítems en el editor (`editRowsStep`), que vuelve al total, o escribir un monto
 * (`'monto'`). Con ítems ya cargados, arranca en el editor. Esc desde la primera pantalla es BACK.
 *
 * El memo guarda la última lista y la moneda de sus precios: si la moneda cambió, avisa que hay que revisar los
 * importes.
 */
export async function editItems<T extends VoucherItemInput>(
  kit: ItemsKit<T>,
  options: EditItemsOptions<T>,
): Promise<Back | T[] | 'monto'> {
  const { memo } = options;
  const remembered = memo.get<ItemsMemo<T> | undefined>();
  let items: readonly T[] = remembered?.items ?? options.start;
  const remember = (list: readonly T[]) => {
    items = list;
    memo.set<ItemsMemo<T>>({ currency: kit.currency, items: [...list] });
  };
  // Pantalla en la que se está y de dónde se llegó al total: Volver desde ahí lleva a la pregunta anterior.
  let screen: 'editor' | 'total' = 'editor';
  let totalFrom: 'carga' | 'editor' = 'editor';
  // Esc en el editor vuelve al total si se llegó desde ahí; si se arrancó en el editor, al paso anterior.
  let fromTotal = false;

  // Otra moneda no borra los ítems (REV-73): los precios quedan escritos en la anterior, así que se avisa.
  if (items.length > 0 && remembered && remembered.currency !== kit.currency) {
    if (!options.quietCurrency) {
      writeTerminalOutput(
        noticePanel(
          `Cambiaste la moneda a ${currencyName(kit.currency)}: revisá los importes de los ítems.`,
          'warning',
        ),
      );
    }

    remember(items);
  }

  if (items.length === 0) {
    const loaded = await loadItems(kit, [], { onChange: remember, stepBack: true });

    if (loaded === BACK) {
      return BACK;
    }

    remember(loaded);
    screen = 'total';
    totalFrom = 'carga';
  }

  for (;;) {
    if (screen === 'total') {
      const choice = await askTotal(kit, items);

      if (choice === BACK && totalFrom === 'editor') {
        screen = 'editor';
        fromTotal = false;
        continue;
      }

      if (choice === BACK) {
        // En la primera carga, a la última pregunta del último ítem.
        const loaded = await loadItems(kit, items, {
          from: items.length - 1,
          onChange: remember,
          startAt: kit.questions.length - 1,
          stepBack: true,
        });

        if (loaded === BACK) {
          return BACK;
        }

        remember(loaded);
        continue;
      }

      if (choice === 'confirmar') {
        return [...items];
      }

      if (choice === 'monto') {
        memo.set(undefined);

        return 'monto';
      }

      screen = 'editor';
      fromTotal = true;
      continue;
    }

    const rows = items.map((item) => ({
      ...kit.describe(item),
      ...(kit.saved && itemToSave(kit, item)?.input ? { canSave: true } : {}),
    }));
    const edits = await editRowsStep(editorTitle(kit.voucher, items.length), rows, {
      ...EDITOR_OPTIONS,
      minRowsNotice: kit.minRowsNotice,
    });

    if (edits === BACK) {
      if (!fromTotal) {
        return BACK;
      }

      screen = 'total';
      continue;
    }

    const applied = await applyEdits(kit, items, edits);

    if (applied !== BACK) {
      remember(applied);
      screen = 'total';
      totalFrom = 'editor';
      fromTotal = false;
    }
  }
}
