import { BILLING_RULES } from '../../modules/billing/billing.rules';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import { pdfDescriptionError } from '../../modules/billing/pdf-description';
import { SALE_CONDITION_KEYS, SALE_CONDITION_LABELS, saleConditionSchema } from '../../modules/billing/sale-condition';
import { amountInputText, parseAmountInput } from '../../modules/interactive/amount-input';
import {
  advancedInputFields,
  type AdvancedOptions,
  type BillingOptionalQuestions,
  billingOptionals,
  type BillingOptionalsContext,
} from '../../modules/interactive/billing-optionals';
import { completeDateInput } from '../../modules/interactive/date-input';
import { totalAfterIvaRates, totalBeforeIvaRates } from '../../modules/interactive/iva-rate';
import { optionalGroup } from '../../modules/interactive/optional-group';
import { scopedRuleValidator } from '../../modules/interactive/rule-validator';
import type { Lens } from '../../modules/interactive/steps/lens';
import { validateBillingDate, validateDate, validateOptionalAmount } from '../../modules/interactive/validators';
import { BACK, type WizardStep } from '../../modules/interactive/wizard';

import { markIfNew } from './new-mark';
import { optionalsGroupDef } from './optionals-step';
import { askTextStep, chooseOrTypeStep, chooseStep } from './prompts';
import { billingAmountValidator } from './steps/amount';
import { type BillingOptionalsGroup, consumerQuestions } from './steps/consumer';
import { currencySteps } from './steps/currency';
import { dateStep, servicePeriodSteps } from './steps/date';
import { ivaRateSteps } from './steps/iva-rates';
import { PDF_DESCRIPTION_HINT } from './text-hints';

/** El validador de una pregunta de un opcional: el formato (`validate`) y las reglas que leen `field`. */
function billingRule(
  context: BillingOptionalsContext,
  field: string,
  current: AdvancedOptions,
  patch: (value: string) => Partial<BillingCommandInput>,
  validate: (value: string) => string | true,
): (value: string) => string | true {
  // Con "Actualizar el monto total" en las alícuotas, las preguntas que siguen ya ven el total nuevo.
  const totalAmount = context.totalLocked ? undefined : totalAfterIvaRates(current.totalUpdate, context.totalAmount);

  return scopedRuleValidator(
    BILLING_RULES,
    field,
    context.rules,
    (value) => ({
      ...advancedInputFields(current),
      ...(totalAmount === undefined ? {} : { totalAmount }),
      ...patch(value),
    }),
    validate,
  );
}

/** Un campo de los opcionales: cada pregunta escribe solo lo suyo. */
function own<K extends keyof AdvancedOptions & string>(key: K): Lens<AdvancedOptions, NonNullable<AdvancedOptions[K]>> {
  return {
    get: (current) => current[key] ?? undefined,
    set: (value) => ({ [key]: value }) as Partial<AdvancedOptions>,
  };
}

/** Una fecha de los opcionales, con las reglas que la leen. */
function optionalDate(
  context: BillingOptionalsContext,
  name: string,
  message: string,
  field: 'billingDate' | 'paymentDueDate',
  validate: (value: string) => string | true,
): WizardStep<AdvancedOptions> {
  return dateStep<AdvancedOptions>({
    date: own(field),
    message,
    name,
    validate: (current) =>
      billingRule(context, field, current, (value) => ({ [field]: completeDateInput(value, new Date()) }), validate),
    writes: [field],
  });
}

/** Las preguntas de cada opcional, una por paso: "Volver" lleva a la anterior, y desde la primera, a la seleccion. */
const QUESTIONS: BillingOptionalQuestions = {
  // Una tasa o "Varias alícuotas", cada una con su monto (`--alicuota TASA:MONTO` repetido).
  alicuota: (context) =>
    ivaRateSteps<AdvancedOptions>({
      amounts: own('ivaRateAmounts'),
      currency: (current) => current.currencyCode,
      initial: (current) => current.ivaRate ?? context.defaultIvaRate,
      message: () => 'Alícuota de IVA:',
      name: 'alicuota',
      rate: own('ivaRate'),
      taxedTotal: (current) => ({
        exemptAmount: current.exemptAmount ?? context.answered?.exemptAmount,
        totalAmount: context.totalLocked
          ? context.totalAmount
          : totalAfterIvaRates(current.totalUpdate, context.totalAmount),
        untaxedAmount: current.untaxedAmount ?? context.answered?.untaxedAmount,
      }),
      // Las alícuotas no escriben el total del flujo: dejan el de antes y el nuevo, y el flujo lo aplica (`splitAdvanced`).
      setTotal: context.totalLocked
        ? undefined
        : (current, total) => {
            const before = totalBeforeIvaRates(current.totalUpdate, context.totalAmount);

            return { totalUpdate: before === undefined || before === total ? undefined : { from: before, to: total } };
          },
      // Las reglas del total (el tope del consumidor final, entre otras) con el total nuevo.
      totalProblem: (current, total) => {
        const problem = billingAmountValidator(context.rules)(amountInputText(total) ?? '');

        return problem === true ? undefined : problem;
      },
    }),
  consumidor: consumerQuestions,
  divisas: (context) =>
    currencySteps<AdvancedOptions>({
      currency: { get: (current) => current, set: (value) => value ?? {} },
      suggestion: context.exchangeRateSuggestion,
    }),
  exento: (context) => [
    {
      name: 'exento',
      writes: ['exemptAmount'],
      run: async (current, { previous }) => {
        const exempt = await askTextStep('Parte exenta del monto total (vacío si no hay):', {
          previousAnswer: amountInputText(previous?.exemptAmount),
          validate: billingRule(
            context,
            'exemptAmount',
            current,
            (value) => ({ exemptAmount: parseAmountInput(value) }),
            validateOptionalAmount,
          ),
        });

        return exempt === BACK ? BACK : { exemptAmount: parseAmountInput(exempt) };
      },
    },
    {
      name: 'no-gravado',
      writes: ['untaxedAmount'],
      run: async (current, { previous }) => {
        const untaxed = await askTextStep('Parte no gravada del monto total (vacío si no hay):', {
          previousAnswer: amountInputText(previous?.untaxedAmount),
          validate: billingRule(
            context,
            'untaxedAmount',
            current,
            (value) => ({ untaxedAmount: parseAmountInput(value) }),
            validateOptionalAmount,
          ),
        });

        return untaxed === BACK ? BACK : { untaxedAmount: parseAmountInput(untaxed) };
      },
    },
  ],
  // La ventana de ARCA (tambien sin las reglas del flujo) y que no quede antes del periodo o del asociado.
  fecha: (context) => [
    optionalDate(context, 'fecha', 'Fecha del comprobante:', 'billingDate', (value) =>
      validateBillingDate(value, context.concept, context.voucherKind, new Date()),
    ),
  ],
  // La descripcion y la condicion de venta del cliente guardado, antes de emitir: vacia, "Según detalle".
  pdf: (context) => [
    {
      name: 'pdf-descripcion',
      writes: ['pdfDescription'],
      run: async (current, { previous }) => {
        const description = await askTextStep('Descripción del comprobante:', {
          hint: PDF_DESCRIPTION_HINT,
          previousAnswer: previous ? previous.pdfDescription : current.pdfDescription,
          validate: (value) => pdfDescriptionError(value) ?? true,
        });

        return description === BACK ? BACK : { pdfDescription: description.trim() || undefined };
      },
    },
    {
      name: 'pdf-condicion-venta',
      writes: ['saleCondition'],
      run: async (current, { previous }) => {
        // Sin una del cliente, la de la config, como las preguntas del PDF: Enter no la saca.
        const answered = previous ? previous.saleCondition : current.saleCondition;
        const saved = answered === undefined ? context.savedClientPdf?.configSaleCondition : answered;
        const condition = await chooseOrTypeStep<string>(
          'Condición de venta:',
          SALE_CONDITION_KEYS.map((key) => ({ keywords: key, label: SALE_CONDITION_LABELS[key], value: key })),
          {
            emptyLabel: 'Sin condición de venta',
            optional: true,
            parse: (text) => text.trim(),
            preferTyped: true,
            previous: saved ?? undefined,
            validate: (text) => (saleConditionSchema.safeParse(text).success ? true : 'Hasta 100 caracteres.'),
          },
        );

        return condition === BACK ? BACK : { saleCondition: condition ?? null };
      },
    },
  ],
  servicio: (context) =>
    servicePeriodSteps<AdvancedOptions>({
      answered: advancedInputFields,
      from: own('serviceStartDate'),
      prefix: 'servicio',
      rules: () => context.rules,
      to: own('serviceEndDate'),
    }),
  transferencia: () => [
    {
      name: 'transferencia',
      run: async (current, { previous }) => {
        const transferMode = await chooseStep(
          'Modalidad de transferencia:',
          [
            {
              description: 'La opción habitual',
              name: 'Sistema de circulación abierta (SCA)',
              value: 'sca' as const,
            },
            { name: 'Agente de depósito colectivo (ADC)', value: 'adc' as const },
          ],
          previous?.transferMode ?? current.transferMode ?? 'sca',
        );

        return transferMode === BACK ? BACK : { transferMode };
      },
    },
  ],
  vencimiento: (context) => [
    optionalDate(context, 'vencimiento', 'Vencimiento del pago:', 'paymentDueDate', (value) =>
      validateDate(value, new Date()),
    ),
  ],
};

const BILLING_OPTIONALS = billingOptionals(QUESTIONS);

export interface BillingOptionalsStepDef<S> {
  /** Nombre del paso en el asistente del flujo. */
  readonly name: string;
  /** Los opcionales antes del paso: de ahi arranca cada respuesta y a eso vuelve lo desmarcado. */
  readonly read: (state: S) => AdvancedOptions;
  readonly write: (advanced: AdvancedOptions, state: S) => Partial<S>;
  readonly context: (state: S) => BillingOptionalsContext;
}

/**
 * El grupo de opcionales de A, B y C con su catalogo: el paso (`billingOptionalsStep`) y, desde el tope de la RG
 * 5700/2025, los datos del consumidor final como obligatorios (`consumerIdentificationSteps`) salen del mismo.
 */
export function billingOptionalsGroup<S>(def: BillingOptionalsStepDef<S>): BillingOptionalsGroup<S> {
  return optionalsGroupDef({
    ...def,
    // El exento respondido antes solo cuenta para "Actualizar el monto total" si sigue marcado.
    stepContext: (context, marked) => (marked.includes('exento') ? context : { ...context, answered: undefined }),
    decorate: (choice) => (choice.value === 'consumidor' ? markIfNew(choice, 'datos-consumidor-final') : choice),
    options: BILLING_OPTIONALS,
    preselected: (context) => context.preselected ?? [],
  });
}

/** Los opcionales de A, B y C (`optionalGroup` con su catalogo): factura, recibo, notas y "Repetir". */
export function billingOptionalsStep<S>(def: BillingOptionalsStepDef<S> | BillingOptionalsGroup<S>): WizardStep<S> {
  return optionalGroup('pick' in def ? def : billingOptionalsGroup(def));
}
