import { formatNumericLabel } from '../../../modules/catalog/labels';
import { relinkedLine } from '../../../modules/interactive/saved-item-lines';
import { BACK, type Back } from '../../../modules/interactive/wizard';
import { hasOtherCurrencyPrice } from '../../../modules/items/saved-items';
import type { VoucherItemInput } from '../../../modules/vouchers/voucher-item';
import type { RowActionsListRow } from '../../../ui';
import { askTextStep } from '../prompts';
import type { AssistantItems } from '../saved-items';

/*
 * Un ítem, pregunta por pregunta, y lo que cada familia pone en su `ItemsKit`: las preguntas, las reglas y cómo se ve
 * una fila. La carga, el total y el editor están en `items-editor`; los guardados, en `saved-item-steps`.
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
export type ItemMode = 'edit' | 'first' | 'more';

export interface ItemPartQuestion {
  readonly mode: ItemMode;
  /** El número del ítem, desde 1. */
  readonly position: number;
  readonly typed: TypedItem;
}

export interface ItemsKit<T extends VoucherItemInput> {
  /** Los ítems guardados, para elegirlos y guardarlos; sin CUIT en la config, no hay. */
  readonly saved?: AssistantItems;
  /** El renglón de la familia a partir del que sale de un ítem guardado. */
  readonly fromSaved: (line: VoucherItemInput) => T;
  /** La unidad como se compara: el texto en A, B y C; el código de ARCA en la E. */
  readonly unitKey: (item: T) => number | string;
  /** La unidad con que se guarda; `undefined` si no se guarda (una seña o una bonificación de la E). */
  readonly unitToSave: (item: T) => string | undefined;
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
export async function askItem<T extends VoucherItemInput>(
  kit: ItemsKit<T>,
  item: ItemRef<T>,
  startAt = 0,
): Promise<Back | T | 'done'> {
  const { mode, position, start } = item;
  const typed = kit.typedOf(start);

  // Un precio guardado en otra moneda no arranca escrito: Enter no lo puede dejar en la del comprobante.
  if (start && hasOtherCurrencyPrice(start, kit.currency)) {
    delete typed.unitPrice;
  }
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

  return relinkedLine(kit.build(typed, start), start, kit.currency);
}
