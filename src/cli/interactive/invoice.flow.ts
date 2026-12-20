import { isIvaConditionAllowed } from '../../modules/billing/billing.iva-receptor';
import type { BillingPreviewItem } from '../../modules/billing/billing.preview';
import type { VoucherKindDefinition } from '../../modules/billing/billing.types';
import { isReceipt } from '../../modules/billing/voucher-kind-map';
import type { StoredClient } from '../../modules/clients/client-store';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { EXPORT_VOUCHER_KIND, type ExportVoucherKind } from '../../modules/export/export.kinds';
import { amountInputText } from '../../modules/interactive/amount-input';
import { initialAdvancedOptions } from '../../modules/interactive/billing-optionals';
import {
  conceptChoices,
  exportInvoiceChoice,
  initialVoucherKind,
  invoiceKindChoices,
  receiverChoices,
  reciboChoices,
} from '../../modules/interactive/choices';
import {
  advancedWithHabitual,
  habitualBankAccountOf,
  habitualConcept,
  savedClientPdfOf,
} from '../../modules/interactive/habitual-prefill';
import {
  billingRuleEnv,
  buildInvoiceInput,
  invoiceFinalize,
  invoiceRuleScope,
  type InvoiceState,
} from '../../modules/interactive/invoice-input';
import { defaultIvaRate, totalProposal } from '../../modules/interactive/iva-rate';
import type { ReceiverFromPadron } from '../../modules/interactive/receiver-document';
import {
  activeSavedClient,
  type SavedClientChoice,
  savedClientChoice,
  savedClientConditionProblem,
} from '../../modules/interactive/saved-client-choice';
import { type ConsumerAmount, type ConsumerContext, consumerContext } from '../../modules/interactive/steps/consumer';
import { fieldLens } from '../../modules/interactive/steps/lens';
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
} from './editable-data';
import { runExportFlow } from './export.flow';
import { withFinalizeNotice } from './finalize-notice';
import { markIfNew } from './new-mark';
import { exchangeRateSuggestionLoader, officialExchangeRateLoader } from './official-exchange-rate';
import {
  type ChosenExportPointOfSale,
  configuredPointOfSale,
  offerSavingPointOfSale,
  pointOfSaleStep,
  withChosenPointOfSale,
} from './point-of-sale';
import { type Choice, chooseStep } from './prompts';
import { offerSavingClient } from './save-client.flow';
import { assistantClients } from './saved-clients';
import { emissionStep, type InteractiveSession, previewAndEmit } from './session';
import { type AmountCurrencyRetry, amountCurrencyRetry, amountStep, billingAmountValidator } from './steps/amount';
import { cbuSteps, offerSavingCbu } from './steps/cbu';
import { consumerIdentificationSteps } from './steps/consumer';
import {
  habitualDependency,
  habitualReceiverStep,
  receiverIvaStep,
  receiverSteps,
  withHabitualAdvanced,
} from './steps/receiver';

const ivaConditionFromQueryFits = (state: InvoiceState): boolean =>
  Boolean(
    state.receiverFromQuery &&
    state.ivaCondition &&
    state.voucherKind &&
    isIvaConditionAllowed(state.voucherKind.letter, state.ivaCondition),
  );

/** Si el documento del cliente guardado del menu Clientes va en ese comprobante (la A y la FCE, solo CUIT). */
const fitsSavedClient = (kind: VoucherKindDefinition, client: SavedClientChoice | undefined): boolean =>
  !client ||
  receiverChoices(kind.letter, kind.isElectronicCredit).some((choice) => choice.value === client.documentType);

/**
 * Los recibos en "Emitir recibo"; si no, las facturas y la E, salvo con un CUIT del padron o un cliente guardado (es
 * para el exterior). Con un cliente del menu Clientes, solo los comprobantes que admiten su documento.
 */
function voucherKindChoices(state: InvoiceState): Array<Choice<ExportVoucherKind | VoucherKindDefinition>> {
  if (state.receipt) {
    return reciboChoices().map((choice) => (choice.value.letter === 'c' ? choice : markIfNew(choice, 'recibos-a-b')));
  }

  return state.receiverFromQuery
    ? invoiceKindChoices().filter((choice) => fitsSavedClient(choice.value, state.savedClient))
    : [...invoiceKindChoices(), markIfNew(exportInvoiceChoice(), 'factura-e')];
}

/** El total y la moneda que deciden si hay que identificar al consumidor final: en "Emitir factura" y "Repetir". */
export const invoiceConsumerAmount = (state: InvoiceState): ConsumerAmount => ({
  billingDate: state.advanced.billingDate,
  currencyCode: state.advanced.currencyCode,
  exchangeRate: state.advanced.exchangeRate,
  sameCurrency: state.advanced.sameCurrency,
  totalAmount: state.totalAmount,
});

/**
 * Los datos del consumidor final en "Emitir factura" y "Repetir": opcionales por debajo del tope y obligatorios desde
 * ahi. `receiver` es quien es el receptor (en "Repetir", el comprobante elegido): con otro, lo escrito se olvida.
 */
export function invoiceConsumer(state: InvoiceState, receiver: string): ConsumerContext | undefined {
  return consumerContext({
    amount: invoiceConsumerAmount(state),
    documentType: state.documentType,
    offered: true,
    receiver,
  });
}

/** La moneda nueva del monto si los opcionales la cambiaron: la del comprobante con todas las respuestas. */
export const invoiceAmountRetry = <S extends InvoiceState>(): AmountCurrencyRetry<S> =>
  amountCurrencyRetry<S>((state) => state.advanced.currencyCode);

/**
 * Pasos del flujo de factura; cada uno se puede deshacer con "Volver".
 *
 * @internal Exportado para los tests.
 */
export function invoiceSteps(
  session: InteractiveSession,
  retry: AmountCurrencyRetry<InvoiceState> = invoiceAmountRetry(),
  /** El cliente de "Emitir una factura a este cliente" (menu Clientes): su condicion se mira al elegir la letra. */
  menuClient?: StoredClient,
): Array<WizardStep<InvoiceState>> {
  const { config } = session.runtime;
  const rules = (state: InvoiceState) => invoiceRuleScope(state, () => billingRuleEnv(session.runtime, new Date()));
  // Uno por flujo: la lista se lee una vez y el aviso de la base ilegible sale una sola vez (CLIENTES-1 PR 4).
  const clients = assistantClients(config);
  // El punto de venta elegido para la E: al volver a elegirla, su lista arranca en ese (TUI-38).
  const exportPointOfSale: ChosenExportPointOfSale = {};
  const officialExchangeRate = officialExchangeRateLoader(session);
  const exchangeRateSuggestion = exchangeRateSuggestionLoader(config, officialExchangeRate);
  const optionals = billingOptionalsGroup<InvoiceState>({
    context: (state) => ({
      concept: state.concept ?? 'servicios',
      consumer: invoiceConsumer(state, `${state.documentType}`),
      defaultIvaRate: defaultIvaRate(config),
      exchangeRateSuggestion,
      rules: rules(state),
      savedClientPdf: savedClientPdfOf(state, state.voucherKind, config),
      totalAmount: state.totalAmount,
      voucherKind: requireStepValue(state.voucherKind, 'voucherKind'),
    }),
    name: 'avanzadas',
    read: (state) => state.advanced,
    write: (advanced) => ({ advanced }),
  });
  const consumer = consumerEdit<InvoiceState>((state) => state.advanced);

  const pickVoucherKind: WizardStep<InvoiceState> = {
    name: 'comprobante',
    run: async (state, { previous }) => {
      // Volver desde el primer paso de la E vuelve a este selector, con la E marcada.
      let picked: ExportVoucherKind | VoucherKindDefinition | undefined = previous?.voucherKind;

      for (;;) {
        const choices = voucherKindChoices(state);
        const voucherKind: Back | ExportVoucherKind | VoucherKindDefinition = await chooseStep<
          ExportVoucherKind | VoucherKindDefinition
        >(
          state.receipt ? '¿Qué recibo querés emitir?' : '¿Qué comprobante querés emitir?',
          choices,
          picked ?? initialVoucherKind(choices),
          undefined,
          { filter: true },
        );

        if (voucherKind === BACK) {
          return BACK;
        }

        if (voucherKind !== EXPORT_VOUCHER_KIND) {
          // El cliente del menu Clientes con una condicion que no va en esa letra: la regla del comando, y otra letra.
          const problem = menuClient && savedClientConditionProblem(menuClient, voucherKind as VoucherKindDefinition);

          if (problem) {
            writeTerminalOutput(noticePanel(`${problem.error} Elegí otro comprobante.`, 'warning'));
            picked = voucherKind;
            continue;
          }

          return { voucherKind: voucherKind as VoucherKindDefinition };
        }

        if ((await runExportFlow(session, undefined, exportPointOfSale)) !== BACK) {
          return { exported: true };
        }

        picked = voucherKind;
      }
    },
    // Con el comprobante ya elegido no se pregunta.
    skip: (state) => Boolean(state.voucherKind),
  };
  // Lo que se edita desde "¿Emitimos?" (TUI-29): todo menos el comprobante. El receptor del padron se saltea, asi que
  // no entra en la lista.
  const billingSteps: Array<WizardStep<InvoiceState>> = [
    ...receiverSteps<InvoiceState>({
      dependsOn: ['comprobante'],
      electronicCredit: (state) => Boolean(state.voucherKind?.isElectronicCredit),
      letter: (state) => state.voucherKind?.letter ?? 'c',
      message: (state) => (isReceipt(state.voucherKind) ? '¿A quién le hacés el recibo?' : '¿A quién le facturás?'),
      rules,
      savedClients: { clients, voucherKind: (state) => state.voucherKind },
      skip: (state) => Boolean(state.receiverFromQuery),
    }).map((step) =>
      editable(
        // Un cliente guardado trae su moneda y su alícuota habituales a los opcionales.
        withHabitualAdvanced(step, {
          config,
          read: (state) => state.advanced,
          voucherKind: (state) => state.voucherKind,
        }),
        receiverEdit(),
      ),
    ),
    // Las opciones son las de la letra, y la marcada sale del padron con el CUIT.
    editable(
      receiverIvaStep<InvoiceState>({
        dependsOn: ['comprobante', 'receptor', 'documento'],
        letter: (state) => state.voucherKind?.letter ?? 'c',
        session,
        skip: ivaConditionFromQueryFits,
      }),
      ivaConditionEdit(),
    ),
    habitualReceiverStep<InvoiceState>((state) => state.voucherKind),
    {
      // Otro cliente guardado (u otro receptor) vuelve a precargar el concepto.
      dependsOn: [habitualDependency('concepto')],
      edit: conceptEdit(),
      name: 'concepto',
      run: async (state, { previous }) => {
        const concept = await chooseStep(
          isReceipt(state.voucherKind) ? '¿Qué estás cobrando?' : '¿Qué estás facturando?',
          conceptChoices(),
          // El habitual del cliente guardado le gana al de la config, como con `--cliente`.
          previous?.concept ?? habitualConcept(state) ?? config.conceptoPorDefecto,
        );

        return concept === BACK ? BACK : { concept };
      },
    },
    // En la moneda de la config, si es extranjera, la pregunta la nombra (REV-74, #12).
    editable(
      amountStep<InvoiceState>({
        amount: fieldLens('totalAmount'),
        currency: (state) => state.advanced.currencyCode,
        label: 'Monto total',
        // Los opcionales pueden cambiar la moneda despues: `finalize` vuelve aca si cambio.
        retry,
        validate: (state) => billingAmountValidator(rules(state)),
        writes: ['totalAmount'],
      }),
      amountEdit('Monto total', (state) => state.advanced.currencyCode),
    ),
    // Desde el tope, el documento del consumidor final, si el total en pesos ya se sabe (pesos o cotizacion cargada).
    ...consumerIdentificationSteps(optionals, { amount: invoiceConsumerAmount, name: 'cf' }).map((step) =>
      editable(step, consumer),
    ),
    ...cbuSteps(config, {
      // Otro cliente guardado (u otro receptor) vuelve a arrancar la lista en su cuenta habitual.
      dependsOn: [habitualDependency('cuenta')],
      habitual: (state) => habitualBankAccountOf(state, state.voucherKind),
    }),
    editable(billingOptionalsStep(optionals), optionalsEdit(optionals)),
    // La moneda o la cotizacion se eligieron en los opcionales: recien ahi se sabe si el total llega al tope.
    ...consumerIdentificationSteps(optionals, {
      amount: invoiceConsumerAmount,
      name: 'cf-final',
      official: officialExchangeRate,
    }).map((step) => editable(step, consumer)),
  ];

  return withFinalizeNotice([
    pickVoucherKind,
    // Sin punto de venta en la config, despues del comprobante: la E lo pide de su lista, adentro de su asistente.
    pointOfSaleStep<InvoiceState>(session, configuredPointOfSale(session)),
    ...billingSteps.map((step) => ({
      ...step,
      skip: (state: InvoiceState) => Boolean(state.exported) || Boolean(step.skip?.(state)),
    })),
  ]);
}

/**
 * El receptor ya cargado, con el CUIT y lo que dijo el padron: "Emitir una factura a este CUIT".
 *
 * @internal Exportado para los tests.
 */
export function invoiceStateForReceiver(receiver: ReceiverFromPadron): Partial<InvoiceState> {
  return {
    documentNumber: receiver.cuit,
    documentType: 'cuit',
    ivaCondition: receiver.ivaCondition,
    receiver,
    receiverFromQuery: true,
  };
}

/**
 * El cliente guardado ya cargado: "Emitir una factura a este cliente" del menu Clientes (CLIENTES-1 PR 4). Como con un
 * CUIT del padron, no se pregunta a quien se factura, y la condicion guardada solo se pregunta si falta.
 */
function invoiceStateForSavedClient(client: StoredClient, config: ArcliConfig): Partial<InvoiceState> {
  const choice = savedClientChoice(client, 'menu');

  return {
    // Sus valores habituales, como `--cliente`: la letra todavía no se eligió (en la C, la alícuota no se usa).
    advanced: advancedWithHabitual(initialAdvancedOptions(config), choice, undefined, config),
    documentNumber: choice.documentNumber,
    documentType: choice.documentType,
    // Sin documento, consumidor final: solo admite esa condición, y uno con otra guardada no llega acá (la ficha lo frena
    // con `savedClientWithoutInvoice`).
    ivaCondition: choice.documentType === 'consumidor-final' ? 'consumidor-final' : choice.ivaCondition,
    receiverFromQuery: true,
    savedClient: choice,
  };
}

/**
 * "Emitir factura" pregunta entre las facturas y "Emitir recibo" (`receipt`), entre los recibos. Con `receiver` arranca
 * con el CUIT y la condicion IVA del padron; con `savedClient`, con el cliente guardado. Devuelve BACK si se volvio
 * antes de la vista previa.
 */
export async function runInvoiceFlow(
  session: InteractiveSession,
  receipt = false,
  receiver?: ReceiverFromPadron,
  savedClient?: StoredClient,
): Promise<Back | undefined> {
  const retry = invoiceAmountRetry();
  const emission = emissionStep<InvoiceState, BillingPreviewItem>((state, context) =>
    // La E ya paso por su propia vista previa, adentro del primer paso.
    state.exported
      ? undefined
      : previewAndEmit(
          withChosenPointOfSale(session, state.pointOfSale),
          buildInvoiceInput(state, session.runtime),
          undefined,
          context,
          activeSavedClient(state),
        ),
  );
  const state = await runWizard(
    invoiceSteps(session, retry, savedClient),
    {
      advanced: initialAdvancedOptions(session.runtime.config),
      receipt,
      ...(receiver ? invoiceStateForReceiver(receiver) : {}),
      ...(savedClient ? invoiceStateForSavedClient(savedClient, session.runtime.config) : {}),
    },
    undefined,
    {
      confirm: emission.confirm,
      finalize: retry.finalize(
        totalProposal(
          (current: InvoiceState) => ({
            currency: current.advanced.currencyCode,
            input: { ...current.advanced, totalAmount: current.totalAmount },
            mark: current.advanced.useRatesTotal,
            validate: (total) =>
              billingAmountValidator(invoiceRuleScope(current, () => billingRuleEnv(session.runtime, new Date())))(
                amountInputText(total) ?? '',
              ),
          }),
          invoiceFinalize(() => billingRuleEnv(session.runtime, new Date())),
        ),
      ),
    },
  );

  if (!state) {
    return BACK;
  }

  if (state.exported) {
    return undefined;
  }

  await offerSavingClient(session.runtime, emission.emitted(), activeSavedClient(state) !== undefined);
  await offerSavingPointOfSale(withChosenPointOfSale(session, state.pointOfSale), emission.authorized());
  await offerSavingCbu(session.runtime.config, state, emission.authorized());

  return undefined;
}
