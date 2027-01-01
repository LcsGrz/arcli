import { currentMonthPeriod, previousMonthPeriod, type ServicePeriod } from '../../lib/dates/periods';
import type { BillingPreviewItem } from '../../modules/billing/billing.preview';
import { BILLING_RULES } from '../../modules/billing/billing.rules';
import { DEFAULT_CURRENCY_CODE } from '../../modules/catalog/currency-defaults';
import { EXPORT_VOUCHER_KIND } from '../../modules/catalog/export-kinds';
import { formatMoneyLabel } from '../../modules/catalog/labels';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { discriminatesIva } from '../../modules/catalog/voucher-kind-map';
import { completeWithSavedItems, type CopyableInvoice, itemsFit } from '../../modules/interactive/billing-items';
import {
  advancedInputFields,
  describeCurrency,
  describeServicePeriod,
} from '../../modules/interactive/billing-optionals';
import { conceptChoices, repeatKindChoices } from '../../modules/interactive/choices';
import type { InvoiceChange } from '../../modules/interactive/correction';
import {
  asksCopiedExempt,
  copiedInvoiceCbu,
  copiedInvoiceNotice,
  copiedReceiverNotice,
  copyInvoiceAmounts,
  copyInvoiceReceiver,
  unsupportedDocumentNotice,
} from '../../modules/interactive/invoice-copy';
import {
  billingRuleEnv,
  buildInvoiceInput,
  invoiceRuleScope,
  type InvoiceState,
} from '../../modules/interactive/invoice-input';
import { defaultIvaRate } from '../../modules/interactive/iva-rate';
import { scopedRuleValidator } from '../../modules/interactive/rule-validator';
import { foreignCurrencyOf, repeatCurrencyLock } from '../../modules/interactive/steps/currency';
import { fieldLens, nestedLens } from '../../modules/interactive/steps/lens';
import { normalizeDocumentNumber, validateCuit } from '../../modules/interactive/validators';
import { BACK, type Back, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../ui';

import { billingOptionalsGroup, billingOptionalsStep } from './advanced-options';
import {
  amountEdit,
  conceptEdit,
  consumerEdit,
  editable,
  ivaConditionEdit,
  optionalsEdit,
  receiverEdit,
  type StepEdit,
} from './editable-data';
import { runExportRepeatFlow } from './export-repeat.flow';
import { withFinalizeNotice } from './finalize-notice';
import { invoiceAmountRetry, invoiceConsumer, invoiceConsumerAmount, invoiceTotalFinalize } from './invoice.flow';
import { pickInvoice, type VoucherPlace } from './invoice-picker';
import { markIfNew } from './new-mark';
import { exchangeRateSuggestionLoader, officialExchangeRateLoader } from './official-exchange-rate';
import {
  type ChosenExportPointOfSale,
  configuredPointOfSale,
  offerSavingPointOfSale,
  pointOfSaleStep,
  withChosenPointOfSale,
  withExportPointOfSale,
} from './point-of-sale';
import { askTextStep, chooseStep } from './prompts';
import { assistantItems } from './saved-items';
import { type EmissionFollowUp, emissionStep, type InteractiveSession, previewAndEmit } from './session';
import { type AmountCurrencyRetry, amountStep, billingAmountValidator } from './steps/amount';
import { cbuSteps, offerSavingCbu } from './steps/cbu';
import { consumerIdentificationSteps } from './steps/consumer';
import { currencySteps } from './steps/currency';
import { servicePeriodSteps } from './steps/date';
import { passportNameStep } from './steps/passport-name';
import { receiverIvaStep, receiverSteps } from './steps/receiver';
import { sameAmountStep } from './steps/same-amount';
import { voucherKindStep } from './voucher-kind-step';

type RepeatPeriod = 'actual' | 'anterior' | 'hoy' | 'otro';

/** Corrigiendo el detalle: dónde se cambia cada cosa. */
const DETAIL_CHANGE_NOTICE =
  'Para cambiar ítems o el monto, respondé "No" en "¿Mismo monto?". La descripción se escribe al generar el PDF.';

/** La condición frente al IVA se edita desde "¿Emitimos?" solo junto con el cliente nuevo. */
const editableIvaCondition = (step: WizardStep<RepeatState>, change: InvoiceChange | undefined) =>
  change === 'cliente' ? editable(step, ivaConditionEdit()) : step;

/** El comprobante A, B, C, FCE o recibo que ya se eligio afuera (Mis comprobantes): no se pregunta. */
export type ChosenRepeatVoucher = VoucherPlace & { readonly voucherKind: VoucherKindDefinition };

/** @internal Exportado para los tests. */
export interface RepeatState extends InvoiceState {
  readonly original?: CopyableInvoice;
  /** Punto de venta del original: puede no ser el configurado si se ingreso a mano. */
  readonly originalPointOfSale?: number;
  /** "¿Mismo monto?": si no, se escribe en el paso siguiente. */
  readonly sameAmount?: boolean;
  /** El periodo elegido; con "otro", desde y hasta se escriben en los pasos siguientes. */
  readonly servicePeriod?: RepeatPeriod;
}

const letterOf = (state: RepeatState) => state.voucherKind?.letter ?? 'c';

/** El aviso de un receptor copiado que la letra elegida no admite (una A a un DNI): pide el CUIT. */
function copiedNotice(state: RepeatState): string | undefined {
  const receiver = state.original ? copyInvoiceReceiver(state.original) : undefined;

  return receiver && state.voucherKind ? copiedReceiverNotice(receiver, state.voucherKind) : undefined;
}

function describePeriod(period: ServicePeriod): string {
  return `${period.from} al ${period.to}`;
}

/**
 * Repetir una factura o un recibo: se elige uno de los ultimos emitidos y se copian el comprobante, el receptor, el concepto,
 * el monto y la alicuota. Las fechas se actualizan: la factura sale con fecha de hoy y el periodo se elige. La factura E
 * corre su propio asistente (`runExportRepeatFlow`).
 *
 * @internal Exportado para los tests.
 */
export function repeatSteps(
  session: InteractiveSession,
  // El de la config; sin el, se elige despues del comprobante (TUI-38).
  pointOfSale: number | undefined,
  today: Date = new Date(),
  retry: AmountCurrencyRetry<RepeatState> = invoiceAmountRetry(),
  chosen?: ChosenRepeatVoucher,
  // Corregir una factura: lo que se pregunta en vez de copiarlo.
  change?: InvoiceChange,
): Array<WizardStep<RepeatState>> {
  const { config } = session.runtime;
  const savedItems = assistantItems(config);
  const rules = (state: RepeatState) => invoiceRuleScope(state, () => billingRuleEnv(session.runtime, new Date()));
  const officialExchangeRate = officialExchangeRateLoader(session);
  const exchangeRateSuggestion = exchangeRateSuggestionLoader(config, officialExchangeRate);
  // El punto de venta elegido para la E: al volver a elegirla, su lista arranca en ese (TUI-38).
  const exportPointOfSale: ChosenExportPointOfSale = {};
  const copiedFrom = (state: RepeatState) =>
    `${state.voucherKind?.arcaType}:${state.originalPointOfSale}:${state.original?.number}`;
  // Con "¿Mismo monto? Sí", o con el monto en la moneda del original, la moneda no se cambia (REV-73).
  const currencyLock = (state: RepeatState) => repeatCurrencyLock(state.original, state.sameAmount);
  const optionals = billingOptionalsGroup<RepeatState>({
    context: (state) => ({
      concept: state.concept ?? 'servicios',
      // El receptor sale del comprobante elegido: con otro, el documento del consumidor final escrito antes se olvida.
      consumer: invoiceConsumer(
        state,
        change === 'cliente' ? `${copiedFrom(state)}:${state.documentType}` : copiedFrom(state),
      ),
      // La alicuota y el exento vienen de la factura elegida: con otra, arrancan con lo copiado de esa.
      copiedFrom: copiedFrom(state),
      currencyLock: currencyLock(state),
      defaultIvaRate: defaultIvaRate(config, state.advanced.ivaRate),
      exchangeRateSuggestion,
      itemized: state.items !== undefined,
      // Con otro monto, el exento se vuelve a preguntar: arranca marcado si el original tenia (REV-70).
      exemptFrom: state.sameAmount === true ? 'copiado' : 'preguntado',
      // Sin alicuota deducida de la factura, que la elija en lugar de caer en la de la config. Con varias copiadas y
      // otro monto, que revise lo de cada una.
      preselected: [
        ...(!state.advanced.ivaRate &&
        (!state.advanced.ivaRateAmounts || state.sameAmount !== true) &&
        (!state.voucherKind || discriminatesIva(state.voucherKind.letter))
          ? ['alicuota' as const]
          : []),
        ...(asksCopiedExempt(state) ? ['exento' as const] : []),
      ],
      rules: rules(state),
      totalAmount: state.totalAmount,
      // Con "Mismo monto" el total es el del original: las alícuotas no lo cambian.
      totalLocked: state.sameAmount === true,
      voucherKind: requireStepValue(state.voucherKind, 'voucherKind'),
    }),
    name: 'opcionales',
    read: (state) => state.advanced,
    write: (advanced) => ({ advanced }),
  });

  const pickVoucherKind: WizardStep<RepeatState> = {
    name: 'tipo',
    skip: () => chosen !== undefined,
    run: (_state, { previous }) =>
      voucherKindStep({
        choices: () =>
          repeatKindChoices(config.emisor.facturaA).map((choice) =>
            choice.value === EXPORT_VOUCHER_KIND ? markIfNew(choice, 'repetir-e') : choice,
          ),
        message: '¿Qué comprobante querés repetir?',
        previous: previous?.voucherKind,
        // La E, del punto de venta de la config o de la lista de WSFEX (TUI-38): volver desde su primera pregunta
        // vuelve a esa lista.
        runExport: () =>
          pointOfSale === undefined
            ? withExportPointOfSale(
                session,
                (ready) => runExportRepeatFlow(ready.session, ready.pointOfSale),
                exportPointOfSale,
              )
            : runExportRepeatFlow(session, pointOfSale),
      }),
  };
  const periods = { actual: currentMonthPeriod(today), anterior: previousMonthPeriod(today) } as const;
  // Lo que se edita desde "¿Emitimos?" (TUI-29): el monto, como te pagan, el periodo, los datos del consumidor final,
  // el CBU y los opcionales. El comprobante que se repite y su receptor (el CUIT y la condicion frente al IVA), no.
  const amount = amountEdit<RepeatState>(
    'Monto total',
    (state) => state.advanced.currencyCode,
    (state) =>
      state.sameAmount
        ? `${formatMoneyLabel(state.totalAmount, state.advanced.currencyCode) ?? ''} (el del original)`
        : undefined,
  );
  const payment: StepEdit<RepeatState> = {
    describe: (state) => describeCurrency(state.advanced),
    id: 'pago',
    label: 'Cómo te pagan',
  };
  const period: StepEdit<RepeatState> = {
    describe: (state) => describeServicePeriod(state.advanced),
    id: 'periodo',
    label: 'Período del servicio',
  };
  const consumer = consumerEdit<RepeatState>((state) => state.advanced);
  const billingSteps: Array<WizardStep<RepeatState>> = [
    {
      dependsOn: ['tipo', 'punto-venta'],
      name: 'factura',
      // Sin `reapply`: escribe `advanced` entero, pero no se edita y va antes de todo lo editable, asi que al pasar sin
      // preguntar ningun paso anterior cambio ese objeto (su respuesta guardada es la de este mismo estado).
      run: async (state, { previous }) => {
        // Con el comprobante ya elegido no hay lista a la que volver: se vuelve a donde se eligio.
        if (chosen && previous) {
          return BACK;
        }

        const voucherKind = requireStepValue(state.voucherKind, 'voucherKind');
        const picked = await pickInvoice(withChosenPointOfSale(session, state.pointOfSale), {
          // Con un documento que ARCLI no maneja no se puede copiar el receptor: el selector lo dice y se elige otro.
          accept: ({ invoice }) => unsupportedDocumentNotice(invoice),
          // Los ítems solo los tiene lo guardado en esta computadora.
          complete: (invoice, records, at) =>
            completeWithSavedItems(invoice, records, { arcaType: voucherKind.arcaType, pointOfSale: at }),
          chosen,
          message: '¿Cuál repetimos?',
          pointOfSale: requireStepValue(state.pointOfSale ?? pointOfSale, 'pointOfSale'),
          previous:
            previous?.original && previous.originalPointOfSale !== undefined
              ? { number: previous.original.number, pointOfSale: previous.originalPointOfSale }
              : undefined,
          voucherKind,
        });

        if (picked === BACK) {
          return BACK;
        }

        const original: CopyableInvoice = picked.invoice;
        // Uno que no se puede copiar ya lo descarto el selector (`accept`).
        const receiver = requireStepValue(copyInvoiceReceiver(original), 'el receptor de la factura');

        const copy = copyInvoiceAmounts(original, voucherKind.letter);
        const foreign = foreignCurrencyOf(original);

        writeTerminalOutput(
          noticePanel(copiedInvoiceNotice(original, voucherKind, { receiverCopied: change !== 'cliente' }), 'info'),
        );

        if (change === 'detalle') {
          writeTerminalOutput(noticePanel(DETAIL_CHANGE_NOTICE, 'info'));
        }

        if (copy.limitation) {
          writeTerminalOutput(
            noticePanel(`${copy.limitation} Revisá la alícuota y el monto antes de emitir.`, 'warning'),
          );
        }

        return {
          advanced: {
            // El monto esta en la moneda del original: se repite en esa moneda y despues se pide la cotizacion.
            currencyCode: foreign ?? DEFAULT_CURRENCY_CODE,
            exchangeRate: undefined,
            exemptAmount: copy.exemptAmount,
            ivaRate: copy.ivaRate,
            ivaRateAmounts: copy.ivaRateAmounts,
            // "¿Cómo te pagan?" arranca en lo del original, como en la E.
            sameCurrency: foreign !== undefined && original.sameCurrency === true,
            untaxedAmount: copy.untaxedAmount,
          },
          // Con otro cliente, del receptor no se copia nada: lo preguntan los pasos que siguen.
          ...(change === 'cliente' ? { concept: receiver.concept } : receiver),
          items: copy.limitation ? undefined : original.savedItems,
          original,
          originalPointOfSale: picked.pointOfSale,
          totalAmount: original.total,
        };
      },
    },
    {
      // Una A (o FCE) vieja a un DNI, CUIL o consumidor final: se pide el CUIT ya, no en el rechazo de la vista previa.
      dependsOn: ['tipo', 'factura'],
      name: 'cuit-receptor',
      run: async (state, { previous }) => {
        writeTerminalOutput(noticePanel(requireStepValue(copiedNotice(state), 'el aviso del receptor'), 'warning'));

        const cuit = await askTextStep('CUIT del receptor', {
          previousAnswer: previous?.documentNumber === undefined ? undefined : String(previous.documentNumber),
          // No puede ser el CUIT emisor (10069).
          validate: scopedRuleValidator(
            BILLING_RULES,
            'documentNumber',
            rules(state),
            (value) => ({ documentNumber: normalizeDocumentNumber(value), documentType: 'cuit' as const }),
            validateCuit,
          ),
        });

        return cuit === BACK
          ? BACK
          : { documentNumber: normalizeDocumentNumber(cuit), documentType: 'cuit', ivaCondition: undefined };
      },
      skip: (state) => change === 'cliente' || copiedNotice(state) === undefined,
      writes: ['documentNumber'],
    },
    ...receiverSteps<RepeatState>({
      dependsOn: ['tipo'],
      letter: letterOf,
      message: () => '¿A quién le facturás?',
      rules,
      skip: () => change !== 'cliente',
    }).map((step) => editable(step, receiverEdit())),
    // ARCA no devuelve la condicion IVA de la factura, asi que se pregunta.
    editableIvaCondition(
      receiverIvaStep<RepeatState>({
        dependsOn: ['tipo', 'factura', 'cuit-receptor', 'receptor', 'documento'],
        letter: letterOf,
        session,
      }),
      change,
    ),
    {
      // Corrigiendo el concepto: arranca marcado el de la factura.
      edit: conceptEdit(),
      name: 'concepto',
      run: async (state, { previous }) => {
        const concept = await chooseStep(
          '¿Qué estás facturando?',
          conceptChoices(),
          previous?.concept ?? state.concept,
        );

        return concept === BACK ? BACK : { concept };
      },
      skip: () => change !== 'detalle',
    },
    editable(
      sameAmountStep<RepeatState>({
        amount: fieldLens('totalAmount'),
        original: (state) => {
          const original = requireStepValue(state.original, 'original');

          return { currency: original.currency, total: original.total };
        },
        // Si no se puede reproducir (tributos, una alicuota que no se deduce), "mismo monto" no daria la misma factura.
        skip: (state) => !state.original || Boolean(copyInvoiceAmounts(state.original, letterOf(state)).limitation),
      }),
      amount,
    ),
    // Va en la moneda de la factura. Con otro monto, el exento y el no gravado del original no se copian: se vuelven a
    // preguntar en los opcionales, con el exento marcado (REV-70).
    editable(
      amountStep<RepeatState>({
        amount: fieldLens('totalAmount'),
        dependsOn: ['factura'],
        currency: (state) => foreignCurrencyOf(state.original),
        items: {
          list: fieldLens('items'),
          // El exento y el no gravado del original no se copian con otro monto y no cuentan; los que se cargaron en los
          // opcionales, sí (con "Mismo monto" lo que hay en `latest` es lo copiado).
          offered: (state, latest) =>
            itemsFit({ ivaRateAmounts: state.advanced.ivaRateAmounts }) &&
            (!latest ||
              itemsFit(latest.sameAmount ? { ivaRateAmounts: latest.advanced.ivaRateAmounts } : latest.advanced)),
          voucherKind: (state) => requireStepValue(state.voucherKind, 'voucherKind'),
          saved: savedItems,
        },
        label: 'Monto total',
        // Al pasar sin preguntar (TUI-29), el exento y el no gravado limpios sobre el `advanced` actual: con la copia
        // guardada, pisaria lo que cambio otro paso.
        reapply: (state, previous) => ({
          ...previous,
          advanced: { ...state.advanced, exemptAmount: undefined, untaxedAmount: undefined },
        }),
        // En pesos, los opcionales pueden cambiar la moneda despues: `finalize` vuelve aca si cambio.
        retry,
        skip: (state) => state.sameAmount === true,
        validate: (state) =>
          billingAmountValidator(
            rules({ ...state, advanced: { ...state.advanced, exemptAmount: undefined, untaxedAmount: undefined } }),
          ),
        write: (totalAmount, state) => ({
          advanced: { ...state.advanced, exemptAmount: undefined, untaxedAmount: undefined },
          totalAmount,
        }),
        writes: ['totalAmount'],
      }),
      amount,
    ),
    // La cotizacion del original ya no sirve: se pide la de hoy, en la moneda del original. La moneda siempre esta
    // trabada (en la del original), asi que el dato es como te pagan y la cotizacion.
    ...currencySteps<RepeatState>({
      currency: {
        get: (state) => state.advanced,
        set: (value, state) => ({ advanced: { ...state.advanced, ...value } }),
      },
      dependsOn: ['factura'],
      lock: currencyLock,
      // En pesos con otro monto la moneda se elige en los opcionales.
      skip: (state) => !foreignCurrencyOf(state.original),
      suggestion: exchangeRateSuggestion,
    }).map((step) => editable(step, payment)),
    // Con un monto nuevo desde el tope, el documento del consumidor final, si el total en pesos ya se sabe.
    ...consumerIdentificationSteps(optionals, { amount: invoiceConsumerAmount, name: 'cf' }).map((step) =>
      editable(step, consumer),
    ),
    {
      edit: period,
      name: 'periodo',
      // Al pasar sin preguntar (TUI-29), solo las fechas que eligio, sobre el `advanced` actual.
      reapply: (state, previous) => ({
        ...previous,
        advanced: {
          ...state.advanced,
          serviceEndDate: previous.advanced?.serviceEndDate,
          serviceStartDate: previous.advanced?.serviceStartDate,
        },
      }),
      run: async (state, { previous }) => {
        const servicePeriod = await chooseStep<RepeatPeriod>(
          'Período del servicio:',
          [
            { description: describePeriod(periods.actual), name: 'Este mes', value: 'actual' },
            { description: describePeriod(periods.anterior), name: 'El mes pasado', value: 'anterior' },
            {
              // Sin fechas de servicio va la fecha del comprobante, que se puede cambiar en los opcionales (#8).
              description: 'La fecha del comprobante: hoy, o la que elijas en los opcionales',
              name: 'Un solo día',
              value: 'hoy',
            },
            { name: 'Otro período', value: 'otro' },
          ],
          previous?.servicePeriod,
        );

        if (servicePeriod === BACK) {
          return BACK;
        }

        const dates = servicePeriod === 'actual' || servicePeriod === 'anterior' ? periods[servicePeriod] : undefined;

        // "Otro período" se escribe en los dos pasos siguientes.
        return {
          advanced: { ...state.advanced, serviceEndDate: dates?.to, serviceStartDate: dates?.from },
          servicePeriod,
        };
      },
      skip: (state) => state.concept === 'productos',
    },
    ...servicePeriodSteps<RepeatState>({
      answered: (state) => advancedInputFields(state.advanced),
      from: nestedLens('advanced', 'serviceStartDate'),
      prefix: 'periodo',
      rules,
      skip: (state) => state.concept === 'productos' || state.servicePeriod !== 'otro',
      to: nestedLens('advanced', 'serviceEndDate'),
    }).map((step) => editable(step, period)),
    ...cbuSteps<RepeatState>(config, {
      // Otro comprobante: la lista vuelve a arrancar en la cuenta del nuevo original (P8).
      dependsOn: ['factura'],
      startAt: (state) => copiedInvoiceCbu(state.original),
    }),
    editable(billingOptionalsStep(optionals), optionalsEdit(optionals)),
    // Con la cotizacion oficial de ARCA, recien despues de los opcionales se sabe si el total llega al tope.
    ...consumerIdentificationSteps(optionals, {
      amount: invoiceConsumerAmount,
      name: 'cf-final',
      official: officialExchangeRate,
    }).map((step) => editable(step, consumer)),
    // El pasaporte puede ser el del receptor o el del consumidor final: va cuando ya se sabe.
    passportNameStep<RepeatState>({
      answer: (passportName) => ({ passportName }),
      dependsOn: ['factura', 'receptor', 'documento'],
      letter: letterOf,
      optionals: 'opcionales',
    }),
  ];

  return withFinalizeNotice([
    pickVoucherKind,
    // Sin punto de venta en la config, despues del comprobante: la E lo pide de su lista antes de su asistente.
    pointOfSaleStep<RepeatState>(session, pointOfSale),
    ...billingSteps.map((step) => ({
      ...step,
      skip: (state: RepeatState) => Boolean(state.exported) || Boolean(step.skip?.(state)),
    })),
  ]);
}

/** Devuelve BACK si se vuelve desde la primera pregunta: con `chosen`, a donde se eligio el comprobante. */
export async function runRepeatFlow(
  session: InteractiveSession,
  chosen?: ChosenRepeatVoucher,
  // Corregir una factura: qué cambia en la nueva y qué avisarle a quien la abrió.
  options: { readonly change?: InvoiceChange; readonly followUp?: EmissionFollowUp<RepeatState> } = {},
): Promise<Back | void> {
  const retry = invoiceAmountRetry<RepeatState>();
  // Esc en "¿Emitimos?" vuelve a la ultima pregunta (TUI-15). Repetir E ya paso por su propia vista previa.
  const emission = emissionStep<RepeatState, BillingPreviewItem>(
    (state, context) =>
      state.exported
        ? undefined
        : previewAndEmit(
            withChosenPointOfSale(session, state.pointOfSale),
            buildInvoiceInput(state, session.runtime),
            undefined,
            context,
          ),
    // Con otro cliente, el receptor sí se puede editar.
    { fixed: options.change === 'cliente' ? 'comprobante' : 'repetido', followUp: options.followUp },
  );
  const state = await runWizard(
    repeatSteps(session, configuredPointOfSale(session), new Date(), retry, chosen, options.change),
    { advanced: { currencyCode: DEFAULT_CURRENCY_CODE, sameCurrency: false }, voucherKind: chosen?.voucherKind },
    undefined,
    {
      confirm: emission.confirm,
      finalize: invoiceTotalFinalize(session, retry),
    },
  );

  if (!state) {
    return BACK;
  }

  if (state.exported) {
    return;
  }

  await offerSavingPointOfSale(withChosenPointOfSale(session, state.pointOfSale), emission.authorized());
  await offerSavingCbu(session.runtime.config, state, emission.authorized());
}
