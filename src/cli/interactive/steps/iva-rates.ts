import { formatMoneyLabel } from '../../../modules/billing/billing.labels';
import type { BillingCommandInput, BillingIvaRate } from '../../../modules/billing/billing.schemas';
import { amountInputText, parseAmountInput } from '../../../modules/interactive/amount-input';
import { ivaRateChoices } from '../../../modules/interactive/choices';
import {
  describeIvaRateAmounts,
  type IvaRateAmounts,
  type IvaRateAnswer,
  ivaRateLabel,
  remainingIvaRateAmount,
  SEVERAL_IVA_RATES,
  totalMatchingIvaRateAmounts,
} from '../../../modules/interactive/iva-rate';
import { applyRowEdits, type RowEdits } from '../../../modules/interactive/row-marks';
import { amountQuestion } from '../../../modules/interactive/steps/amount';
import type { Lens } from '../../../modules/interactive/steps/lens';
import { validateAmount } from '../../../modules/interactive/validators';
import { BACK, type Back, type WizardDependency, type WizardStep } from '../../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../../ui';
import { actionChoice } from '../action-choice';
import { markIfNew } from '../new-mark';
import { askTextStep, type Choice, chooseStep, editRowsStep } from '../prompts';

/** Lo que falta repartir se calcula con esto: el total, el exento y el no gravado respondidos hasta ahi. */
type TaxedTotal = Pick<BillingCommandInput, 'exemptAmount' | 'untaxedAmount'> & { readonly totalAmount?: number };

export interface IvaRateStepsDef<S> {
  /** Prefijo de los dos pasos: `alicuota` da `alicuota` (la lista) y `alicuota-varias`. */
  readonly name: string;
  /** La pregunta de la lista: "Alícuota de IVA:". */
  readonly message: (state: S) => string;
  /** La tasa sola (`--alicuota TASA`). */
  readonly rate: Lens<S, BillingIvaRate>;
  /** Las alicuotas con su monto (`--alicuota TASA:MONTO` repetido). */
  readonly amounts: Lens<S, IvaRateAmounts>;
  /** La que arranca marcada si no se respondio: la deducida, la habitual, la de la config o 21%. */
  readonly initial: (state: S) => BillingIvaRate;
  /** La moneda de los montos, como la nombran las preguntas ("Monto con IVA al 21% en USD:"). */
  readonly currency: (state: S) => string | undefined;
  /** El total, el exento y el no gravado: de ahi sale lo que falta repartir. */
  readonly taxedTotal: (state: S) => TaxedTotal;
  readonly dependsOn?: readonly WizardDependency[];
  /**
   * Con esto, si la suma de las alicuotas no coincide con el total se ofrece "Actualizar el monto total": escribe el
   * total que queda (el nuevo, o el de antes si no se actualizo) junto a las alicuotas. Sin esto no se ofrece.
   */
  readonly setTotal?: (state: S, total: number) => Partial<S>;
  /**
   * Por que el total nuevo no se puede usar (por ejemplo, supera el tope de la nota), o `undefined`: la opcion de
   * actualizarlo sale deshabilitada con ese motivo.
   */
  readonly totalProblem?: (state: S, total: number) => string | undefined;
  /**
   * Si el flujo escribe el total en la respuesta de las alicuotas: la respuesta de antes sin la actualizacion del total
   * si el monto cambio despues (otro monto escrito, que gana), o la misma. Las alicuotas se conservan.
   */
  readonly withoutStaleTotal?: (state: S, previous: Partial<S>) => Partial<S>;
  readonly skip?: (state: S) => boolean;
}

/** Una alicuota mientras se carga: la tasa elegida y, si ya se respondio, su monto. */
interface Entry {
  readonly amount?: number;
  readonly rate: BillingIvaRate;
}

/** Hasta cuantas: una por tasa (la misma dos veces ARCA no la acepta, 10022). */
const MAX_RATES = ivaRateChoices().length;

/** La pregunta de cada alicuota y su monto, y el resumen despues de la segunda. */
type Question = 'amount' | 'more' | 'rate';

/** "Alícuota de IVA:" con las tasas y, al final, "Varias alícuotas". */
function rateListChoices(): Array<Choice<IvaRateAnswer>> {
  return [
    ...ivaRateChoices(),
    markIfNew<IvaRateAnswer>(
      { description: 'Cada una con su monto, IVA incluido', name: 'Varias alícuotas', value: SEVERAL_IVA_RATES },
      'varias-alicuotas',
    ),
  ];
}

/** Las tasas de la alicuota `index`: sin las de las otras ya cargadas. */
function rateChoices(entries: readonly Entry[], index: number): Array<Choice<BillingIvaRate>> {
  const taken = new Set(entries.filter((_, position) => position !== index).map((entry) => entry.rate));

  return ivaRateChoices().filter((choice) => !taken.has(choice.value));
}

const complete = (entries: readonly Entry[]): IvaRateAmounts =>
  entries.flatMap((entry) => (entry.amount === undefined ? [] : [{ amount: entry.amount, rate: entry.rate }]));

/**
 * "Alícuota de IVA:" como siempre, con "Varias alícuotas" al final, y despues de esa opcion las alicuotas una por una:
 * "Alícuota N:", "Monto con IVA al 21%:" y, desde la segunda, "¿Agregamos otra alícuota?" con lo cargado. Elegir una
 * tasa sola termina como antes. La segunda alicuota en adelante arranca con lo que falta repartir del total. Esc vuelve
 * a la pregunta anterior, con lo cargado; desde "Alícuota 1:", a la lista con "Varias alícuotas" marcada. Al volver al
 * paso con alicuotas cargadas (desde adelante, al elegir de nuevo "Varias alícuotas" o por el control final de la
 * suma), arranca en el resumen. La suma se controla al final (`IVA_RATE_AMOUNTS_MATCH_TOTAL_RULE`): el exento y el no
 * gravado se pueden responder despues.
 */
export function ivaRateSteps<S>(def: IvaRateStepsDef<S>): Array<WizardStep<S>> {
  const several = (state: S) => def.amounts.get(state) !== undefined;

  const list: WizardStep<S> = {
    dependsOn: def.dependsOn,
    name: def.name,
    run: async (state, { previous }) => {
      const answered = previous as S | undefined;
      const marked: IvaRateAnswer | undefined = answered
        ? several(answered)
          ? SEVERAL_IVA_RATES
          : def.rate.get(answered)
        : def.amounts.get(state)?.length
          ? SEVERAL_IVA_RATES
          : def.rate.get(state);
      const answer = await chooseStep(def.message(state), rateListChoices(), marked ?? def.initial(state), undefined, {
        filter: true,
      });

      if (answer === BACK) {
        return BACK;
      }

      // Las cargadas (las copiadas, o las de antes) siguen: el paso siguiente arranca con ellas.
      return answer === SEVERAL_IVA_RATES
        ? { ...def.rate.set(undefined, state), ...def.amounts.set(def.amounts.get(state) ?? [], state) }
        : { ...def.rate.set(answer, state), ...def.amounts.set(undefined, state) };
    },
    skip: def.skip,
  };

  const amounts: WizardStep<S> = {
    // Como la lista: otra factura (en una nota) arranca con las suyas, no con las cargadas para la anterior.
    dependsOn: def.dependsOn,
    name: `${def.name}-varias`,
    reapply: def.withoutStaleTotal ? (state, previous) => def.withoutStaleTotal!(state, previous) : undefined,
    run: async (state, { failedState, previous: stored }) => {
      const previous = stored && def.withoutStaleTotal ? def.withoutStaleTotal(state, stored) : stored;
      const loaded = (previous ? def.amounts.get(previous as S) : undefined) ?? def.amounts.get(state) ?? [];
      // Con lo que ya se actualizo del total (el paso se vuelve a abrir con su respuesta de antes).
      const asked = previous ? ({ ...state, ...previous } as S) : state;
      const result = await askIvaRateAmounts(asked, def, loaded, failedState);

      if (result === BACK) {
        return BACK;
      }

      return {
        ...def.amounts.set(result.amounts, state),
        ...(def.setTotal && result.total !== undefined ? def.setTotal(asked, result.total) : {}),
      };
    },
    skip: (state) => Boolean(def.skip?.(state)) || !several(state),
    writes: ['ivaRateAmounts'],
  };

  return [list, amounts];
}

/** Lo que queda de cargar las alicuotas: cada una con su monto y el total del comprobante (el nuevo si se actualizo). */
interface LoadedIvaRates {
  readonly amounts: IvaRateAmounts;
  readonly total: number | undefined;
}

/** Lo que se elige en el resumen: seguir, agregar otra, modificar o borrar alicuotas, o actualizar el total. */
type SummaryChoice = 'actualizar' | 'modificar' | boolean;

/**
 * Las alicuotas una por una, desde el resumen si ya hay dos o mas cargadas. Devuelve las cargadas hasta la ultima que
 * se confirmo con "No, seguir", con el total que queda, o BACK desde "Alícuota 1:". En el resumen, ademas de agregar
 * otra, se modifican o borran las cargadas (la lista con acciones por fila) y, si la suma no coincide con el total, se
 * actualiza el total con la suma.
 */
async function askIvaRateAmounts<S>(
  state: S,
  def: IvaRateStepsDef<S>,
  loaded: IvaRateAmounts,
  /** El estado con todo lo respondido, si se volvio por el control final: de ahi salen el exento y el no gravado. */
  failedState?: S,
): Promise<Back | LoadedIvaRates> {
  let entries: Entry[] = [...loaded];
  const currency = def.currency(state);
  // El total que se va a usar: el del flujo, o el que se actualizo con la suma en este paso.
  const exempt = failedState ? def.taxedTotal(failedState) : undefined;
  const base: TaxedTotal = {
    ...def.taxedTotal(state),
    ...(exempt ? { exemptAmount: exempt.exemptAmount, untaxedAmount: exempt.untaxedAmount } : {}),
  };
  const total = base.totalAmount;
  const taxed = (): TaxedTotal => ({ ...base, totalAmount: total });
  // Con alicuotas cargadas (una o mas), arranca en el resumen.
  let index = entries.length >= 1 ? entries.length - 1 : 0;
  let question: Question = entries.length >= 1 ? 'more' : 'rate';
  // La alicuota que se pide vino del resumen: Esc vuelve a el, no al monto de la primera.
  let fromSummary = false;

  for (;;) {
    if (question === 'rate') {
      const current = entries[index];
      const rate = await askEntryRate(entries, index, current?.rate ?? (index === 0 ? def.initial(state) : undefined));

      if (rate === BACK) {
        if (index === 0) {
          return BACK;
        }

        index -= 1;
        question = index === 0 && !fromSummary ? 'amount' : 'more';
        continue;
      }

      entries[index] = { ...current, rate };
      question = 'amount';
      continue;
    }

    const entry = entries[index] as Entry;

    if (question === 'amount') {
      const amount = await askEntryAmount(entry, index === 0 ? [] : entries.slice(0, index), taxed(), currency);

      if (amount === BACK) {
        question = 'rate';
        continue;
      }

      entries[index] = { ...entry, amount };

      if (index === 0) {
        index = 1;
        fromSummary = false;
        question = 'rate';
      } else {
        question = 'more';
      }

      continue;
    }

    // Lo cargado hasta esta: "No, seguir" deja afuera las que siguen (si se volvio desde una de ellas).
    const shown = complete(entries.slice(0, index + 1));
    const missing = remainingIvaRateAmount(taxed(), shown) !== undefined;
    const full = index + 1 >= MAX_RATES;
    const update = def.setTotal ? totalMatchingIvaRateAmounts(taxed(), shown) : undefined;
    const more = await chooseStep<SummaryChoice>(
      `Van ${describeIvaRateAmounts(shown, currency)}. ¿Agregamos otra alícuota?`,
      [
        // Termina el paso: el ✓, como "No, guardarlo así". Sumar otra pide más datos: el ✎.
        actionChoice('check', 'No, seguir', false),
        actionChoice('edit', 'Sí, agregar otra alícuota', true, {
          disabled: full ? 'Ya están todas las alícuotas' : false,
        }),
        actionChoice('edit', 'Modificar o borrar alícuotas', 'modificar' as const, {
          description: 'Elegí cuáles cambiar, sin volver a cargarlas todas',
        }),
        ...(update === undefined
          ? []
          : [
              actionChoice(
                'check',
                `Actualizar el monto total a ${formatMoneyLabel(update, currency)}`,
                'actualizar' as const,
                {
                  description: `Hoy es ${formatMoneyLabel(total ?? 0, currency)}: lo cambia por la suma y sigue`,
                  disabled: def.totalProblem?.(state, update) ?? false,
                },
              ),
            ]),
      ],
      missing && !full,
    );

    if (more === BACK) {
      question = 'amount';
      continue;
    }

    if (more === 'actualizar') {
      return { amounts: shown, total: update };
    }

    if (more === 'modificar') {
      const edited = await editLoadedRates(entries.slice(0, index + 1), { currency, def, state, taxed });

      if (edited !== BACK) {
        entries = edited.entries;
        index = edited.add ? entries.length : entries.length - 1;
        question = edited.add ? 'rate' : 'more';
        fromSummary = true;
      }

      continue;
    }

    if (!more) {
      return { amounts: shown, total };
    }

    index += 1;
    fromSummary = true;
    question = 'rate';
  }
}

/** "Alícuotas (2): modificá o borrá las que quieras, o presioná Enter para continuar". */
const editorTitle = (count: number) =>
  `Alícuotas (${count}): modificá o borrá las que quieras, o presioná Enter para continuar`;

const EDITOR_OPTIONS = {
  addLabel: '+ Agregar alícuota',
  minRows: 1,
  minRowsNotice:
    'Queda al menos una alícuota: con una sola tasa, volvé a "Alícuota de IVA" y elegila. Para cambiarla, modificala con espacio.',
};

interface RatesEditor<S> {
  readonly currency: string | undefined;
  readonly def: IvaRateStepsDef<S>;
  readonly state: S;
  readonly taxed: () => TaxedTotal;
}

/**
 * Las alicuotas cargadas en la lista con acciones por fila (espacio modifica, Backspace borra, "+ Agregar"): se borran
 * las marcadas y se vuelve a preguntar cada marcada para modificar, con su tasa y su monto de antes. Esc (en la lista o
 * en una pregunta) deja todo como estaba: BACK.
 */
async function editLoadedRates<S>(
  loaded: readonly Entry[],
  editor: RatesEditor<S>,
): Promise<Back | { readonly add: boolean; readonly entries: Entry[] }> {
  const rows = loaded.map((entry) => ({
    detail: 'IVA incluido',
    title: ivaRateLabel(entry.rate),
    total: formatMoneyLabel(entry.amount ?? 0, editor.currency),
  }));
  const edits: Back | RowEdits = await editRowsStep(editorTitle(loaded.length), rows, EDITOR_OPTIONS);

  if (edits === BACK) {
    return BACK;
  }

  const applied = applyRowEdits(loaded, edits);
  const entries = [...applied.rows];

  for (const position of applied.edit) {
    const entry = await askRate(entries, position, editor);

    if (entry === BACK) {
      return BACK;
    }

    entries[position] = entry;
  }

  if (edits.add && entries.length >= MAX_RATES) {
    writeTerminalOutput(noticePanel('Ya están todas las alícuotas: no se puede agregar otra.', 'warning'));

    return { add: false, entries };
  }

  return { add: edits.add, entries };
}

/** "Alícuota 2:" con las tasas que quedan (sin las de las otras ya cargadas): la tasa, o BACK. */
function askEntryRate(
  entries: readonly Entry[],
  index: number,
  initial: BillingIvaRate | undefined,
): Promise<Back | BillingIvaRate> {
  const choices = rateChoices(entries, index);

  return chooseStep(`Alícuota ${index + 1}:`, choices, initial ?? choices[0]?.value, undefined, { filter: true });
}

/**
 * "Monto con IVA al 21%:" de `entry`, que arranca con lo que falta repartir del total sin contar `others` (Enter lo
 * acepta) y con lo que ya tenia escrito. El monto, o BACK.
 */
async function askEntryAmount(
  entry: Entry,
  others: readonly Entry[],
  taxed: TaxedTotal,
  currency: string | undefined,
  /** Propone lo que falta aunque no haya otras (al modificar la unica que queda): la primera al cargar no propone nada. */
  proposeAlways = false,
): Promise<Back | number | undefined> {
  const fallback =
    others.length === 0 && !proposeAlways
      ? undefined
      : amountInputText(remainingIvaRateAmount(taxed, complete(others)));
  const answer = await askTextStep(amountQuestion(`Monto con IVA al ${ivaRateLabel(entry.rate)}`, currency), {
    defaultValue: fallback,
    previousAnswer: amountInputText(entry.amount),
    validate: (value) => (!value.trim() && fallback !== undefined ? true : validatePositiveAmount(value)),
  });

  return answer === BACK ? BACK : parseAmountInput(answer.trim() || fallback || '');
}

/** La tasa y el monto de la alicuota `position`, con lo que tenia escrito; Esc en la tasa es BACK, en el monto vuelve a la tasa. */
async function askRate<S>(entries: readonly Entry[], position: number, editor: RatesEditor<S>): Promise<Back | Entry> {
  const current = entries[position] as Entry;
  let rate: BillingIvaRate | undefined;

  for (;;) {
    if (rate === undefined) {
      const picked = await askEntryRate(entries, position, current.rate);

      if (picked === BACK) {
        return BACK;
      }

      rate = picked;
    }

    const others = entries.filter((_, other) => other !== position);
    const amount = await askEntryAmount({ ...current, rate }, others, editor.taxed(), editor.currency, true);

    if (amount === BACK) {
      rate = undefined;
      continue;
    }

    return { amount, rate };
  }
}

/** Como el monto total, y mayor a cero: una alicuota sin monto no va. */
function validatePositiveAmount(value: string): string | true {
  const valid = validateAmount(value);

  if (valid !== true) {
    return valid;
  }

  return (parseAmountInput(value) ?? 0) > 0 ? true : 'El monto tiene que ser mayor a 0.';
}
