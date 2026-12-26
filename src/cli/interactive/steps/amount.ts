import type { BillingItem } from '../../../modules/billing/billing.items';
import { BILLING_RULES } from '../../../modules/billing/billing.rules';
import type { VoucherKindDefinition } from '../../../modules/catalog/voucher-kind.types';
import { amountInputText, parseAmountInput } from '../../../modules/interactive/amount-input';
import type { BillingRuleScope } from '../../../modules/interactive/billing-optionals';
import { scopedRuleValidator } from '../../../modules/interactive/rule-validator';
import { AMOUNT_CURRENCY_FIELD, amountCurrencyCode, amountQuestion } from '../../../modules/interactive/steps/amount';
import { type Lens, reapplyLens } from '../../../modules/interactive/steps/lens';
import { validateAmount } from '../../../modules/interactive/validators';
import { BACK, type WizardDependency, type WizardFinalize, type WizardStep } from '../../../modules/interactive/wizard';
import { askTextStep } from '../prompts';
import type { AssistantItems } from '../saved-items';
import { TAB_ANSWER } from '../text-hints';

import { billingItemsKit, billingItemsSum } from './billing-items';
import { editItems } from './items-editor';

/**
 * La moneda nueva cuando `finalize` vuelve al monto porque los opcionales cambiaron la moneda en que se escribio
 * (REV-74, #12): el estado de la pregunta es el de antes de los opcionales, asi que la recuerda el `finalize` del
 * flujo (`finalize`) y la pregunta la nombra (`currency`).
 */
export interface AmountCurrencyRetry<S> {
  readonly finalize: (inner: WizardFinalize<S>) => WizardFinalize<S>;
  /** La moneda que nombra la pregunta si se volvio por el error de `finalize` (`error`); si no, `undefined`. */
  readonly currency: (error: string | undefined) => string | undefined;
  /** El estado con todo lo respondido la última vez que se llegó al final, si se llegó. */
  readonly last: () => S | undefined;
}

/** `finalCurrency` es la moneda con que sale el comprobante, con todas las respuestas. */
export function amountCurrencyRetry<S>(finalCurrency: (state: S) => string | undefined): AmountCurrencyRetry<S> {
  let pending: string | undefined;
  let last: S | undefined;

  return {
    currency: (error) => (error ? pending : undefined),
    finalize: (inner) => (state) => {
      const failed = inner(state);
      const fields = failed ? [failed.field].flat() : [];

      pending = fields.includes(AMOUNT_CURRENCY_FIELD) ? finalCurrency(state) : undefined;
      last = state;

      return failed;
    },
    last: () => last,
  };
}

export interface AmountStepDef<S> {
  /** Por defecto, `monto`. */
  readonly name?: string;
  readonly amount: Lens<S, number>;
  /** El comienzo de la pregunta ("Monto total", "Monto de la nota de crédito"): sigue la moneda si no es pesos. */
  readonly label: string | ((state: S) => string);
  /** La moneda del monto, como se sabe al preguntarlo. */
  readonly currency: (state: S) => string | undefined;
  /**
   * Si la moneda se puede cambiar despues (en los opcionales): el paso guarda en `amountCurrency` la moneda en que se
   * pregunto, para que `finalize` controle que no cambie, y al volver por ese error la pregunta nombra la nueva.
   */
  readonly retry?: AmountCurrencyRetry<S>;
  /** El validador con lo que el flujo sabe (el tope de la NC, las reglas); por defecto, el formato del monto. */
  readonly validate?: (state: S) => (value: string) => string | true;
  /** Lo que escribe ademas del monto (por ejemplo, descartar lo que dependia del monto anterior). */
  readonly write?: (amount: number | undefined, state: S) => Partial<S>;
  /**
   * Al pasar sin preguntar (TUI-29): por defecto, el monto de la respuesta guardada sobre el estado actual
   * (`reapplyLens`), con los campos de la raiz que escribio `write`. Si `write` escribe un objeto anidado entero, el
   * flujo da el suyo.
   */
  readonly reapply?: WizardStep<S>['reapply'];
  readonly dependsOn?: readonly WizardDependency[];
  readonly skip?: (state: S) => boolean;
  /** Los campos de la entrada que escribe, para `finalize`. */
  readonly writes?: readonly string[];
  /** Con esto, en lugar del monto se pueden cargar ítems (Tab): el total es su suma. */
  readonly items?: AmountItemsDef<S>;
}

interface AmountItemsDef<S> {
  readonly list: Lens<S, BillingItem[]>;
  readonly voucherKind: (state: S) => VoucherKindDefinition;
  /** Los ítems guardados, para elegirlos y guardarlos. */
  readonly saved: AssistantItems | undefined;
  /**
   * Si con lo ya elegido se pueden cargar ítems (`itemsFit`). `latest` es lo respondido la última vez que se llegó al
   * final: al editar el monto desde la vista previa, ahí está lo elegido en los opcionales.
   */
  readonly offered: (state: S, latest: S | undefined) => boolean;
}

/** Lo que dice la ayuda de la pregunta del monto. */
const ITEMS_TAB_HINT = 'cargar ítems (cantidad y precio)';

/**
 * Con `retry`, la moneda en que se escribio la ultima respuesta (`amountCurrency`), si sigue valiendo: al editar el
 * monto o volver a el, la de los opcionales, que van despues y que el estado de la pregunta todavia no tiene (TUI-50).
 * Si un paso anterior cambia la moneda (la factura asociada, el original de "Repetir"), el monto lo declara en
 * `dependsOn` y no hay respuesta anterior. `finalize` controla igual que coincida con la del comprobante.
 */
function askedCurrency<S>(def: AmountStepDef<S>, previous: Partial<S> | undefined): string | undefined {
  return def.retry
    ? (previous as { readonly [AMOUNT_CURRENCY_FIELD]?: string } | undefined)?.[AMOUNT_CURRENCY_FIELD]
    : undefined;
}

/**
 * El monto, escrito como en los flags (`1.500,50`) y validado igual, con la moneda en la pregunta si no es pesos
 * (REV-74, #12). Al volver arranca escrito. Lo comparten "Emitir factura" y "Emitir recibo", las notas, "Repetir" y
 * "Cargar un archivo". Con `items`, Tab pasa a cargarlos (`editItems`) y con ellos ya cargados (o copiados) arranca ahí.
 */
export function amountStep<S>(def: AmountStepDef<S>): WizardStep<S> {
  return {
    dependsOn: def.dependsOn,
    name: def.name ?? 'monto',
    run: async (state, { error, memo, previous, proposed }) => {
      const currency = def.retry?.currency(error) ?? askedCurrency(def, previous) ?? def.currency(state);
      const label = typeof def.label === 'string' ? def.label : def.label(state);
      const offered = def.items !== undefined && def.items.offered(state, def.retry?.last());
      const answered = previous as S | undefined;
      // Lo ya respondido manda (con monto, sin ítems); sin respuesta, los copiados.
      const start = offered ? (def.items?.list.get(answered ?? state) ?? []) : [];
      let loading = start.length > 0;
      // Si se llegó con Tab, Esc en la primera pantalla de los ítems vuelve al monto.
      let fromAmount = false;
      // Los ítems que se descartaron no dejan su suma escrita.
      let dropped = false;
      const written = (amount: number | undefined, items?: BillingItem[]) => {
        const patch = {
          ...(def.write ? def.write(amount, state) : def.amount.set(amount, state)),
          ...def.items?.list.set(items, state),
        };

        return def.retry ? { ...patch, amountCurrency: amountCurrencyCode(currency) } : patch;
      };

      for (;;) {
        if (loading && def.items) {
          const kit = billingItemsKit({
            currency: amountCurrencyCode(currency),
            validateTotal: (total) => (def.validate?.(state) ?? validateAmount)(amountInputText(total) ?? ''),
            saved: def.items.saved,
            voucherKind: def.items.voucherKind(state),
          });
          const items = await editItems(kit, { memo, quietCurrency: error !== undefined, start });

          if (items === BACK) {
            if (!fromAmount) {
              return BACK;
            }
          } else if (items === 'monto') {
            dropped = true;
          } else {
            return written(billingItemsSum(items), items);
          }

          loading = false;
          continue;
        }

        const answer = await askTextStep(amountQuestion(label, currency), {
          // Si `finalize` propone un monto (el que cierra con las alícuotas), arranca escrito con ese.
          previousAnswer: dropped
            ? undefined
            : amountInputText(
                proposed ? def.amount.get(proposed as S) : answered ? def.amount.get(answered) : undefined,
              ),
          tab: offered ? ITEMS_TAB_HINT : undefined,
          validate: def.validate?.(state) ?? validateAmount,
        });

        if (answer === BACK) {
          return BACK;
        }

        if (answer === TAB_ANSWER) {
          loading = true;
          fromAmount = true;
          continue;
        }

        return written(parseAmountInput(answer));
      }
    },
    reapply: def.reapply ?? reapplyLens(def.amount),
    skip: def.skip,
    writes: def.retry ? [...(def.writes ?? []), AMOUNT_CURRENCY_FIELD] : def.writes,
  };
}

/** El validador del total de A, B y C: el formato (`base`, por defecto el del monto) y las reglas que leen el total. */
export function billingAmountValidator(
  rules: BillingRuleScope,
  base: (value: string) => string | true = validateAmount,
): (value: string) => string | true {
  return scopedRuleValidator(
    BILLING_RULES,
    'totalAmount',
    rules,
    (value) => ({ totalAmount: parseAmountInput(value) }),
    base,
  );
}
