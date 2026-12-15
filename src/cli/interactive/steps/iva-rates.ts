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
} from '../../../modules/interactive/iva-rate';
import { amountQuestion } from '../../../modules/interactive/steps/amount';
import type { Lens } from '../../../modules/interactive/steps/lens';
import { validateAmount } from '../../../modules/interactive/validators';
import { BACK, type Back, type WizardDependency, type WizardStep } from '../../../modules/interactive/wizard';
import { actionChoice } from '../action-choice';
import { markIfNew } from '../new-mark';
import { askTextStep, type Choice, chooseStep } from '../prompts';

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
    run: async (state, { previous }) => {
      const loaded = (previous ? def.amounts.get(previous as S) : undefined) ?? def.amounts.get(state) ?? [];
      const result = await askIvaRateAmounts(state, def, loaded);

      return result === BACK ? BACK : def.amounts.set(result, state);
    },
    skip: (state) => Boolean(def.skip?.(state)) || !several(state),
    writes: ['ivaRateAmounts'],
  };

  return [list, amounts];
}

/**
 * Las alicuotas una por una, desde el resumen si ya hay dos o mas cargadas. Devuelve las cargadas hasta la ultima que
 * se confirmo con "No, seguir", o BACK desde "Alícuota 1:".
 */
async function askIvaRateAmounts<S>(
  state: S,
  def: IvaRateStepsDef<S>,
  loaded: IvaRateAmounts,
): Promise<Back | IvaRateAmounts> {
  const entries: Entry[] = [...loaded];
  const currency = def.currency(state);
  let index = entries.length >= 2 ? entries.length - 1 : 0;
  let question: Question = entries.length >= 2 ? 'more' : 'rate';

  for (;;) {
    if (question === 'rate') {
      const current = entries[index];
      const choices = rateChoices(entries, index);
      const rate = await chooseStep(
        `Alícuota ${index + 1}:`,
        choices,
        current?.rate ?? (index === 0 ? def.initial(state) : choices[0]?.value),
        undefined,
        { filter: true },
      );

      if (rate === BACK) {
        if (index === 0) {
          return BACK;
        }

        index -= 1;
        question = index === 0 ? 'amount' : 'more';
        continue;
      }

      entries[index] = { ...current, rate };
      question = 'amount';
      continue;
    }

    const entry = entries[index] as Entry;

    if (question === 'amount') {
      const remaining =
        index === 0 ? undefined : remainingIvaRateAmount(def.taxedTotal(state), complete(entries.slice(0, index)));
      const fallback = amountInputText(remaining);
      const answer = await askTextStep(amountQuestion(`Monto con IVA al ${ivaRateLabel(entry.rate)}`, currency), {
        defaultValue: fallback,
        previousAnswer: amountInputText(entry.amount),
        validate: (value) => (!value.trim() && fallback !== undefined ? true : validatePositiveAmount(value)),
      });

      if (answer === BACK) {
        question = 'rate';
        continue;
      }

      entries[index] = { ...entry, amount: parseAmountInput(answer.trim() || fallback || '') };

      if (index === 0) {
        index = 1;
        question = 'rate';
      } else {
        question = 'more';
      }

      continue;
    }

    // Lo cargado hasta esta: "No, seguir" deja afuera las que siguen (si se volvio desde una de ellas).
    const shown = complete(entries.slice(0, index + 1));
    const missing = remainingIvaRateAmount(def.taxedTotal(state), shown) !== undefined;
    const full = index + 1 >= MAX_RATES;
    const more = await chooseStep(
      `Van ${describeIvaRateAmounts(shown, currency)}. ¿Agregamos otra alícuota?`,
      [
        // Termina el paso: el ✓, como "No, guardarlo así". Sumar otra pide más datos: el ✎.
        actionChoice('check', 'No, seguir', false),
        actionChoice('edit', 'Sí, agregar otra alícuota', true, {
          disabled: full ? 'Ya están todas las alícuotas' : false,
        }),
      ],
      missing && !full,
    );

    if (more === BACK) {
      question = 'amount';
      continue;
    }

    if (!more) {
      return shown;
    }

    index += 1;
    question = 'rate';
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
