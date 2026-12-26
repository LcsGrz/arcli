import { DEFAULT_CURRENCY_CODE } from '../../../modules/catalog/currency-defaults';
import { formatMoneyLabel, formatNumericLabel } from '../../../modules/catalog/labels';
import { applyItemEdits, type RowEdits } from '../../../modules/interactive/row-marks';
import { amountCurrencyCode } from '../../../modules/interactive/steps/amount';
import { BACK, type Back, type StepMemo } from '../../../modules/interactive/wizard';
import { noticePanel, type RowActionsListRow, writeTerminalOutput } from '../../../ui';
import { actionChoice } from '../action-choice';
import { askTextStep, chooseStep, editRowsStep } from '../prompts';

/*
 * La carga y la edición de ítems del asistente, igual en A, B, C y E: pregunta por pregunta el primero y los siguientes
 * hasta Enter vacío, el total con sus opciones y la lista con acciones por fila. Lo propio de cada uno (las preguntas,
 * las reglas y cómo se ve una fila) lo pone su `ItemsKit`.
 */

/** Lo escrito en cada pregunta de un ítem, como se tipea. */
export interface TypedItem {
  description?: string;
  quantity?: string;
  /** En la E, el código de ARCA; en A, B y C, el texto. */
  unit?: number | string;
  unitPrice?: string;
}

/** Como se carga un ítem: el primero (con valores por defecto), uno más (Enter vacío termina) o uno que se modifica. */
type ItemMode = 'edit' | 'first' | 'more';

export interface ItemPartQuestion {
  readonly mode: ItemMode;
  /** El número del ítem, desde 1. */
  readonly position: number;
  readonly typed: TypedItem;
}

export interface ItemsKit<T> {
  /** La moneda de los precios, como la nombran las preguntas. */
  readonly currency: string;
  /** Lo que nombra el total: "la factura", "la nota de crédito". */
  readonly voucher: string;
  /** Las preguntas de un ítem, en orden; la primera es la descripción (`askDescription`). */
  readonly questions: ReadonlyArray<(question: ItemPartQuestion) => Promise<Back | true>>;
  readonly typedOf: (item: T | undefined) => TypedItem;
  readonly build: (typed: TypedItem, start: T | undefined) => T;
  readonly describe: (item: T) => Omit<RowActionsListRow, 'mark'>;
  readonly total: (items: readonly T[]) => number;
  /** Si el total se puede confirmar; si no, el motivo. */
  readonly totalProblem: (items: readonly T[]) => string | true;
  /** Con esto el total también ofrece escribir un monto sin ítems (A, B y C; en la E los ítems son obligatorios). */
  readonly amountChoice?: boolean;
  /** Lo que dice el editor al querer borrar el último. */
  readonly minRowsNotice: string;
}

/** "1 ítem", "3 ítems", "1.200 ítems": el total del paso y la fila de "¿Qué datos cambiamos?". */
export function itemsCount(count: number): string {
  return count === 1 ? '1 ítem' : `${formatNumericLabel(count)} ítems`;
}

/**
 * Una pregunta de texto del ítem: arranca con lo escrito, que se puede borrar. Vacía, es el valor por defecto si hay
 * (como lo devuelve el prompt) y, si no, vacía: lo escrito antes no vuelve, y la descripción pide escribirla.
 */
export async function askTextPart(
  message: string,
  key: 'description' | 'quantity' | 'unitPrice',
  typed: TypedItem,
  options: {
    readonly defaultValue?: string;
    /** Arranca vacía aunque se hubiera escrito algo: en "Enter para terminar", vacía tiene que terminar. */
    readonly blank?: boolean;
    readonly validate: (value: string) => string | true;
  },
): Promise<Back | true> {
  const { defaultValue } = options;
  const answer = await askTextStep(message, {
    defaultValue,
    previousAnswer: options.blank ? undefined : typed[key],
    validate: (value) => (!value.trim() && defaultValue !== undefined ? true : options.validate(value)),
  });

  if (answer === BACK) {
    return BACK;
  }

  typed[key] = answer.trim() || defaultValue || '';

  return true;
}

/** "Descripción del ítem 2 (Enter para terminar):", con la regla de cada familia (`validate`). */
export function askDescription(
  { mode, position, typed }: ItemPartQuestion,
  options: { readonly defaultValue: string; readonly validate: (value: string) => string | true },
): Promise<Back | true> {
  const more = mode === 'more';

  return askTextPart(
    more ? `Descripción del ítem ${position} (Enter para terminar):` : `Descripción del ítem ${position}:`,
    'description',
    typed,
    {
      blank: more,
      defaultValue: mode === 'first' ? options.defaultValue : undefined,
      validate: (value) => (more && !value.trim() ? true : options.validate(value)),
    },
  );
}

interface ItemRef<T> {
  readonly mode: ItemMode;
  readonly position: number;
  /** Lo que tenía, si se modifica. */
  readonly start?: T;
}

/**
 * Un ítem, pregunta por pregunta, desde `startAt`. Esc vuelve a la pregunta anterior del ítem, con lo escrito; desde la
 * descripción, devuelve BACK. En `more`, Enter vacío en la descripción termina (`done`).
 */
async function askItem<T>(kit: ItemsKit<T>, item: ItemRef<T>, startAt = 0): Promise<Back | T | 'done'> {
  const { mode, position, start } = item;
  const typed = kit.typedOf(start);
  let index = startAt;

  for (let ask = kit.questions[index]; ask; ask = kit.questions[index]) {
    const answer = await ask({ mode, position, typed });

    if (answer === BACK) {
      if (index === 0) {
        return BACK;
      }

      index -= 1;
      continue;
    }

    if (index === 0 && mode === 'more' && !typed.description?.trim()) {
      return 'done';
    }

    index += 1;
  }

  return kit.build(typed, start);
}

interface LoadOptions<T> {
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
async function loadItems<T>(kit: ItemsKit<T>, items: readonly T[], options: LoadOptions<T>): Promise<Back | T[]> {
  const loaded = [...items];
  let position = options.from ?? loaded.length;
  let startAt = options.startAt ?? 0;

  for (;;) {
    const existing = loaded[position];
    const mode: ItemMode = existing ? 'edit' : position === 0 ? 'first' : 'more';
    const item = await askItem(kit, { mode, position: position + 1, start: existing }, startAt);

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
async function applyEdits<T>(kit: ItemsKit<T>, items: readonly T[], edits: RowEdits): Promise<Back | T[]> {
  const applied = applyItemEdits(items, edits);
  const next = [...applied.items];

  for (const index of applied.edit) {
    const item = await askItem(kit, { mode: 'edit', position: index + 1, start: next[index] });

    if (item === BACK || item === 'done') {
      return BACK;
    }

    next[index] = item;
  }

  return edits.add ? loadItems(kit, next, { stepBack: false }) : next;
}

type TotalChoice = 'confirmar' | 'modificar' | 'monto';

/** El total con sus opciones: confirmarlo, modificar los ítems o escribir un monto. Si no se puede, dice por qué. */
function askTotal<T>(kit: ItemsKit<T>, items: readonly T[]): Promise<Back | TotalChoice> {
  const valid = kit.totalProblem(items);

  return chooseStep<TotalChoice>(
    `Importe total de ${kit.voucher}: ${formatMoneyLabel(kit.total(items), kit.currency)} (${itemsCount(items.length)})`,
    [
      actionChoice('check', 'Confirmar', 'confirmar' as const, { disabled: valid === true ? false : valid }),
      actionChoice('edit', 'Modificar los ítems', 'modificar' as const, {
        description: 'Modificar, borrar o agregar ítems',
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

const EDITOR_OPTIONS = { addLabel: '+ Agregar ítem', minRows: 1 };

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
export async function editItems<T>(kit: ItemsKit<T>, options: EditItemsOptions<T>): Promise<Back | T[] | 'monto'> {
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

    const edits = await editRowsStep(editorTitle(kit.voucher, items.length), items.map(kit.describe), {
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
