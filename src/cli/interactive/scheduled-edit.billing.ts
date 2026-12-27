import { formatArcaDateAsArgentineDate, formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { expected } from '../../lib/objects/expected';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import { resolveBillingDateRange } from '../../modules/billing/billing.date-range';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import { DEFAULT_PDF_DESCRIPTION } from '../../modules/billing/pdf-description';
import { formatSaleCondition, resolveSaleCondition } from '../../modules/catalog/sale-condition';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { isFceInvoice, isNote, isReceipt } from '../../modules/catalog/voucher-kind-map';
import { findBankAccount, listBankAccounts } from '../../modules/config/bank-accounts';
import {
  type AdvancedOptionKey,
  type AdvancedOptions,
  type BillingOptionalsContext,
  describeCurrency,
  describeServicePeriod,
} from '../../modules/interactive/billing-optionals';
import { choiceName, conceptChoices } from '../../modules/interactive/choices';
import { completeDateInput } from '../../modules/interactive/date-input';
import type { InvoiceState } from '../../modules/interactive/invoice-input';
import { defaultIvaRate } from '../../modules/interactive/iva-rate';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { validateDate, validateIssuingPointOfSale } from '../../modules/interactive/validators';
import { BACK, type Back, type WizardStep } from '../../modules/interactive/wizard';
import type { StoredPending } from '../../modules/pending/pending-store';
import { scheduledBillingInput } from '../../modules/pending/scheduled-edit';
import { fromCents } from '../../modules/vouchers/voucher-record.values';
import { systemClock } from '../../services/time/system-clock';

import { actionChoice } from './action-choice';
import { billingOptionalSteps } from './advanced-options';
import { exchangeRateSuggestionLoader, officialExchangeRateLoader } from './official-exchange-rate';
import { askPointOfSale, pointOfSaleList } from './point-of-sale';
import { chooseStep } from './prompts';
import { answerOf, defineField, type Editing, type Field, type Flags, NO_MEMO } from './scheduled-edit.field';
import { cbuSteps } from './steps/cbu';
import { dateStep } from './steps/date';

/* Los demás datos de A, B, C, FCE y recibos en "Editar": las preguntas de "¿Agregamos algo más?" y las de cada flujo. */

/** El punto de venta, de la lista de ARCA; también en la E. */
export function pointOfSaleField({ shown, original, session }: Editing): Field {
  const service = shown.servicio;

  return defineField<number>({
    ask: (current) =>
      askPointOfSale(pointOfSaleList(session, service), {
        include: 'enabled',
        message: 'Punto de venta:',
        previous: current,
        validate: validateIssuingPointOfSale[service],
      }),
    current: shown.puntoVenta,
    flags: (pointOfSale) => ['--punto-venta', String(pointOfSale)],
    id: 'punto-venta',
    label: 'Punto de venta',
    original: original.puntoVenta,
    value: String(shown.puntoVenta),
  });
}

/** La cuenta de cobro de una factura FCE, como al emitirla. */
function bankAccountField({ shown, original, session }: Editing, kind: VoucherKindDefinition): Field {
  const { config } = session.runtime;
  const steps = cbuSteps<InvoiceState>(config);
  const stateOf = (pending: StoredPending): InvoiceState => {
    const { cbu, cbuAlias } = scheduledBillingInput(pending);
    const saved = listBankAccounts(config).accounts.find((account) => account.cbu === cbu);

    const bankAccount: InvoiceState['bankAccount'] = saved
      ? { kind: 'guardada', nombre: saved.nombre }
      : { kind: 'otra' };

    return { advanced: { currencyCode: 'ARS', sameCurrency: false }, bankAccount, cbu, cbuAlias, voucherKind: kind };
  };
  const current = stateOf(shown);
  const edit = expected(steps.find((step) => step.edit)?.edit, 'la fila de la cuenta');

  return defineField<InvoiceState>({
    ask: () => answerOf(steps.slice(1), current, { cuenta: current, cbu: current, 'alias-cbu': current }),
    current,
    flags: ({ bankAccount, cbu, cbuAlias }) => {
      const saved =
        bankAccount?.kind === 'guardada'
          ? findBankAccount(listBankAccounts(config).accounts, bankAccount.nombre)
          : null;

      return saved
        ? ['--cuenta', saved.nombre]
        : ['--cbu', expected(cbu, 'el CBU'), ...(cbuAlias ? ['--alias', cbuAlias] : [])];
    },
    id: 'cuenta',
    label: edit.label,
    original: stateOf(original),
    value: edit.describe(
      current.bankAccount?.kind === 'guardada' ? current : { ...current, bankAccount: { kind: 'otra' } },
      NO_MEMO,
    ),
  });
}

function periodField({ shown, original }: Editing): Field {
  type Period = { readonly from: string; readonly to: string };
  const periodOf = (pending: StoredPending): Period => {
    const { desde, hasta } = expected(scheduledBillingInput(pending).associatedPeriod, 'el período asociado');

    return { from: expected(desde, 'desde'), to: expected(hasta, 'hasta') };
  };
  const current = periodOf(shown);
  const end = (side: 'desde' | 'hasta', key: keyof Period): WizardStep<Period> =>
    dateStep<Period>({
      date: fieldLens(key),
      message: `Período ${side}:`,
      name: `periodo-${side}`,
      validate: () => (value) => validateDate(value, new Date()),
    });

  return defineField<Period>({
    ask: () =>
      answerOf([end('desde', 'from'), end('hasta', 'to')], current, {
        'periodo-desde': current,
        'periodo-hasta': current,
      }),
    current,
    flags: ({ from, to }) => ['--pd', completeDateInput(from, new Date()), '--ph', completeDateInput(to, new Date())],
    id: 'periodo',
    label: 'Período asociado',
    original: periodOf(original),
    value: `${current.from} al ${current.to}`,
  });
}

/** Lo que cargan los opcionales de ese comprobante, con las fechas con que sale también si no se escribieron. */
function advancedOf(pending: StoredPending, kind: VoucherKindDefinition): AdvancedOptions & BillingCommandInput {
  const input = scheduledBillingInput(pending);
  const day = isoDateToArcaDate(expected(pending.contexto?.programada?.para, 'el día'));
  const dates = resolveBillingDateRange(input, kind, day);
  const written = (date: string | undefined) => (date ? formatArcaDateAsArgentineDate(date) : undefined);

  return {
    ...input,
    paymentDueDate: written(dates.paymentDueDate),
    serviceEndDate: written(dates.serviceEndDate),
    serviceStartDate: written(dates.serviceStartDate),
  };
}

/** Los datos de A, B, C, FCE y recibos que no son los de todos los días. */
export function billingExtraFields(editing: Editing, kind: VoucherKindDefinition): Field[] {
  const { shown, original, session } = editing;
  const { config, cuit } = session.runtime;
  const input = scheduledBillingInput(shown);
  const current = advancedOf(shown, kind);
  const before = advancedOf(original, kind);
  const itemized = input.items !== undefined;
  const associated = input.associatedVoucher !== undefined;
  const context: BillingOptionalsContext = {
    concept: input.concept,
    defaultIvaRate: defaultIvaRate(config),
    exchangeRateSuggestion: exchangeRateSuggestionLoader(config, officialExchangeRateLoader(session)),
    // En una nota sobre un comprobante, la moneda y la alícuota salen de él.
    hidden: associated ? ['alicuota', 'divisas'] : [],
    itemized,
    rules: {
      context: () => ({ emitterCuit: cuit, today: formatDateAsArcaDate(systemClock.now()), voucherKind: kind }),
      draft: (patch) => ({ ...input, ...patch }),
    },
    savedClientPdf: { client: '', configSaleCondition: config.condicionVenta },
    totalAmount: input.totalAmount ?? (shown.totalCentavos === undefined ? undefined : fromCents(shown.totalCentavos)),
    totalLocked: true,
    voucherKind: kind,
  };

  /** Las preguntas de un opcional, o una sola de ellas; sin el opcional en este comprobante, ninguna fila. */
  const optional = (
    key: AdvancedOptionKey,
    def: {
      readonly id?: string;
      readonly label?: string;
      readonly only?: string;
      readonly flags: (answer: AdvancedOptions) => Flags;
      readonly value?: string;
    },
  ): Field[] => {
    const option = billingOptionalSteps(key, context);

    if (!option) {
      return [];
    }

    const steps = def.only ? option.steps.filter((step) => step.name === def.only) : option.steps;

    return [
      defineField<AdvancedOptions>({
        ask: () => answerOf(steps, current, Object.fromEntries(steps.map(({ name }) => [name, current]))),
        current,
        flags: def.flags,
        id: def.id ?? key,
        label: def.label ?? option.label,
        original: before,
        value: def.value ?? option.describe(current),
      }),
    ];
  };

  const amountFlags = (flag: string, amount: number | null | undefined): Flags =>
    amount ? [flag, formatArgentineAmountInput(amount)] : [];
  const condition = (options: AdvancedOptions) =>
    resolveSaleCondition(options, { condicionVenta: config.condicionVenta });

  const currencyFlags = (answer: AdvancedOptions): Flags => {
    const foreign = isForeignCurrency(answer);
    const rate = answer.exchangeRateSource ? undefined : answer.exchangeRate;

    // Ni la misma moneda ni una cotización escrita se pueden sacar con un flag: el archivo las conserva.
    if (
      answer.currencyCode === before.currencyCode &&
      ((before.sameCurrency && !answer.sameCurrency) || (before.exchangeRate && !rate && !answer.sameCurrency))
    ) {
      return [];
    }

    return [
      '--moneda',
      foreign ? expected(answer.currencyCode, 'la moneda') : 'PES',
      ...(foreign && answer.sameCurrency ? ['--misma-moneda'] : []),
      ...(foreign && rate && !answer.sameCurrency ? ['--cm', formatArgentineAmountInput(rate)] : []),
    ];
  };

  return [
    defineField<BillingCommandInput['concept']>({
      ask: (answer) =>
        chooseStep(isReceipt(kind) ? '¿Qué estás cobrando?' : '¿Qué estás facturando?', conceptChoices(), answer),
      current: input.concept,
      flags: (concept) => ['--concepto', concept],
      id: 'concepto',
      label: 'Concepto',
      original: before.concept,
      value: choiceName(conceptChoices(), input.concept) ?? input.concept,
    }),
    ...optional('servicio', {
      flags: ({ serviceEndDate, serviceStartDate }) =>
        serviceStartDate && serviceEndDate ? ['--sd', serviceStartDate, '--sh', serviceEndDate] : [],
      value: describeServicePeriod(current),
    }),
    ...optional('vencimiento', {
      flags: ({ paymentDueDate }) => (paymentDueDate ? ['--vto', paymentDueDate] : []),
    }),
    ...optional('divisas', { flags: currencyFlags, label: 'Moneda', value: describeCurrency(current) }),
    ...optional('alicuota', {
      flags: ({ ivaRate, ivaRateAmounts }) =>
        ivaRateAmounts?.length
          ? ivaRateAmounts.flatMap(({ amount, rate }) => [
              '--alicuota',
              `${rate}:${formatArgentineAmountInput(amount)}`,
            ])
          : ['--alicuota', expected(ivaRate ?? context.defaultIvaRate, 'la alícuota')],
    }),
    ...optional('exento', {
      flags: ({ exemptAmount }) => amountFlags('--exento', exemptAmount),
      id: 'exento',
      label: 'Importe exento',
      only: 'exento',
      value: current.exemptAmount ? formatArgentineAmountInput(current.exemptAmount) : 'no hay',
    }),
    ...optional('exento', {
      flags: ({ untaxedAmount }) => amountFlags('--nogravado', untaxedAmount),
      id: 'no-gravado',
      label: 'Importe no gravado',
      only: 'no-gravado',
      value: current.untaxedAmount ? formatArgentineAmountInput(current.untaxedAmount) : 'no hay',
    }),
    ...optional('transferencia', {
      flags: ({ transferMode }) => ['--transferencia', transferMode ?? 'sca'],
    }),
    ...(itemized
      ? []
      : optional('pdf', {
          flags: ({ pdfDescription }) => ['--descripcion', pdfDescription ?? DEFAULT_PDF_DESCRIPTION],
          id: 'descripcion',
          label: 'Descripción',
          only: 'pdf-descripcion',
          value: current.pdfDescription ?? DEFAULT_PDF_DESCRIPTION,
        })),
    ...optional('pdf', {
      flags: (answer) => {
        const chosen = condition(answer);

        return chosen ? ['--condicion-venta', chosen] : ['--sin-condicion-venta'];
      },
      id: 'condicion-venta',
      label: 'Condición de venta',
      only: 'pdf-condicion-venta',
      value: formatSaleCondition(condition(current)) ?? 'sin condición de venta',
    }),
    pointOfSaleField(editing),
    ...(isFceInvoice(kind) ? [bankAccountField(editing, kind)] : []),
    // Solo se puede prender: no hay flag que la saque.
    ...(isNote(kind) && kind.isElectronicCredit && associated ? [cancellationField(editing)] : []),
    ...(input.associatedPeriod ? [periodField(editing)] : []),
  ];
}

function cancellationField({ shown, original }: Editing): Field {
  const annuls = scheduledBillingInput(shown).cancellation;

  return defineField<boolean>({
    ask: async (answer): Promise<Back | boolean> => {
      const chosen = await chooseStep(
        '¿El comprador rechazó la factura?',
        [actionChoice('check', 'Sí, es una nota de anulación', true), actionChoice('cross', 'No', false)],
        answer,
      );

      return chosen === BACK ? BACK : chosen;
    },
    current: annuls,
    flags: (cancellation) => (cancellation ? ['--anulacion'] : []),
    id: 'anulacion',
    label: 'Anulación',
    original: scheduledBillingInput(original).cancellation,
    value: annuls ? 'Sí' : 'No',
  });
}
