import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { creditNoteOverTotalHint, isCreditNoteOverTotal } from '../../modules/billing/billing.associated-lookup';
import { verifyStoredAssociated } from '../../modules/billing/billing.associated-verify';
import type { BillingPreviewItem } from '../../modules/billing/billing.preview';
import { EXPORT_VOUCHER_KINDS, type ExportVoucherKind } from '../../modules/catalog/export-kinds';
import { formatMoneyLabel } from '../../modules/catalog/labels';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { discriminatesIva, isNote, isReceipt, noteSide } from '../../modules/catalog/voucher-kind-map';
import { formatVoucherLabel, formatVoucherWithArticle } from '../../modules/catalog/voucher-names';
import { amountInputText, parseAmountInput } from '../../modules/interactive/amount-input';
import { type AssociatedKind, associatedKindGroups } from '../../modules/interactive/associated-kinds';
import { completeWithSavedItems, itemsFit } from '../../modules/interactive/billing-items';
import {
  type AdvancedOptionKey,
  type AdvancedOptions,
  initialAdvancedOptions,
} from '../../modules/interactive/billing-optionals';
import { conceptChoices, noteKindChoices } from '../../modules/interactive/choices';
import { canComputeDifference } from '../../modules/interactive/correction';
import { completeDateInput } from '../../modules/interactive/date-input';
import { habitualConcept, habitualIvaRate, savedClientPdfOf } from '../../modules/interactive/habitual-prefill';
import {
  copyInvoiceAmounts,
  copyInvoiceReceiver,
  unsupportedDocumentNotice,
} from '../../modules/interactive/invoice-copy';
import { defaultIvaRate, totalProposal } from '../../modules/interactive/iva-rate';
import { canChooseNoteCurrency, noteCurrencyChoices } from '../../modules/interactive/note-currency';
import {
  asksOwnNoteData,
  buildNoteInput,
  copyNoteInvoice,
  isPeriodNote,
  noteCurrency,
  noteFinalCurrency,
  noteFinalize,
  type NoteInputEnv,
  noteInvoiceFromArca,
  type NoteKind,
  noteReadAssociated,
  noteReceiverKey,
  type NoteRuleEnv,
  noteRuleScope,
  noteRuleValidator,
  type NoteState,
  noteWithVerifiedAssociated,
  requiredNoteCancellation,
} from '../../modules/interactive/note-input';
import { activeSavedClient } from '../../modules/interactive/saved-client-choice';
import { consumerContext } from '../../modules/interactive/steps/consumer';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { validateAmount, validateDate } from '../../modules/interactive/validators';
import { BACK, type Back, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { describeAssociatedVerification, describeLocalLookup } from '../../modules/local-data/local-save.presenter';
import type { IssuedVoucher } from '../../modules/vouchers/voucher-history';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';

import { actionChoice } from './action-choice';
import { billingOptionalsGroup, billingOptionalsStep } from './advanced-options';
import { waitForArca } from './arca-wait';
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
import type { EmissionContext } from './emission-closing';
import { runExportNoteFlow } from './export-note.flow';
import { withFinalizeNotice } from './finalize-notice';
import { pickNoteInvoice, type VoucherPlace } from './invoice-picker';
import { chooseKindInTwoSteps } from './kind-two-steps';
import { exchangeRateSuggestionLoader, officialExchangeRateLoader } from './official-exchange-rate';
import {
  type ChosenExportPointOfSale,
  configuredPointOfSale,
  offerSavingPointOfSale,
  pointOfSaleStep,
  withChosenPointOfSale,
} from './point-of-sale';
import { chooseStep } from './prompts';
import { offerSavingClient } from './save-client.flow';
import { assistantClients } from './saved-clients';
import { assistantItems } from './saved-items';
import { type EmissionFollowUp, emissionStep, type InteractiveSession, previewAndEmit } from './session';
import { type AmountCurrencyRetry, amountCurrencyRetry, amountStep, billingAmountValidator } from './steps/amount';
import { consumerIdentificationSteps } from './steps/consumer';
import { dateStep } from './steps/date';
import { expectedTotalFinalize, expectedTotalStep } from './steps/expected-total';
import { ivaRateSteps } from './steps/iva-rates';
import { passportNameStep } from './steps/passport-name';
import {
  habitualDependency,
  habitualReceiverStep,
  receiverIvaStep,
  receiverSteps,
  withHabitualAdvanced,
} from './steps/receiver';

/** El asociado A, B, C, FCE o recibo que ya se eligio afuera (Mis comprobantes): no se pregunta. */
export type ChosenNoteVoucher = VoucherPlace & { readonly voucherKind: VoucherKindDefinition };

const isOverNote = (state: NoteState): boolean => isNote(state.invoiceKind);

/** Como el CLI y la E: una NC no tiene tope ni se anula entera si ajusta otra NC. */
const isOverCreditNote = (state: NoteState): boolean => noteSide(state.invoiceKind) === 'credito';

/**
 * "¿Sobre qué comprobante?" en dos niveles: la familia y, si tiene mas de una opcion, el comprobante. Volver desde el
 * segundo nivel vuelve a las familias; desde el primer paso de la nota E, a la lista donde estaba la E.
 */
async function askAssociatedKind(
  session: InteractiveSession,
  state: NoteState,
  previous: AssociatedKind | undefined,
  // El punto de venta elegido para la nota E: al volver a elegirla, su lista arranca en ese (TUI-38).
  exportPointOfSale: ChosenExportPointOfSale,
): Promise<Back | Pick<NoteState, 'exported' | 'invoiceKind' | 'target'>> {
  const kind = state.kind ?? 'credito';
  return chooseKindInTwoSteps<AssociatedKind, Pick<NoteState, 'exported' | 'invoiceKind' | 'target'>>({
    familyQuestion: '¿Sobre qué comprobante?',
    groups: associatedKindGroups(kind, session.runtime.config.emisor.facturaA),
    onPicked: async (value) => {
      if (!isExportKind(value)) {
        return { invoiceKind: value, target: 'factura' };
      }

      return (await runExportNoteFlow(session, kind, value, exportPointOfSale)) === BACK ? BACK : { exported: true };
    },
    previous,
  });
}

function isExportKind(kind: ExportVoucherKind | VoucherKindDefinition): kind is ExportVoucherKind {
  return (EXPORT_VOUCHER_KINDS as readonly unknown[]).includes(kind);
}

/** `la factura C 00003-00000045`, para el aviso del tope de la NC. */
function describeInvoice(state: NoteState, invoice: IssuedVoucher): string {
  const name = state.invoiceKind ? formatVoucherWithArticle(state.invoiceKind) : 'el comprobante';

  return state.invoicePointOfSale === undefined
    ? name
    : `${name} ${formatVoucherNumber(state.invoicePointOfSale, invoice.number)}`;
}

/**
 * Opcionales que la nota no ofrece: la alicuota tiene su paso, la moneda es la de la factura o pesos (tiene su paso; en
 * los opcionales solo se elige en las de periodo) y, si anula el total, exento y no gravado se copian de la factura.
 */
function hiddenNoteOptions(state: NoteState): AdvancedOptionKey[] {
  return [
    'alicuota',
    'transferencia',
    // Sobre un comprobante, la moneda es la suya (el receptor tambien: sus datos solo se piden desde el tope).
    ...(asksOwnNoteData(state) ? [] : (['divisas'] as const)),
    ...(state.annulsTotal ? (['exento'] as const) : []),
  ];
}

/**
 * Una NC sobre una factura en su moneda puede anularla entera. Con varias alicuotas o tributos no se puede armar una
 * nota igual a la factura (solo parcial), y en pesos sobre un comprobante en otra moneda los totales no se comparan.
 */
function canAnnulTotal(state: NoteState): boolean {
  const invoice = state.invoice;

  return Boolean(
    state.kind === 'credito' &&
    invoice &&
    state.currency !== 'pesos' &&
    !isOverCreditNote(state) &&
    !copyInvoiceAmounts(invoice, state.invoiceKind?.letter ?? 'c').limitation,
  );
}

async function askAnnulScope(
  state: NoteState,
  previous?: boolean,
): Promise<Back | Pick<NoteState, 'annulsTotal' | 'totalAmount'>> {
  const invoice = requireStepValue(state.invoice, 'invoice');
  const scope = await chooseStep(
    '¿Total o parcial?',
    [
      { name: `Anular el total (${formatMoneyLabel(invoice.total, invoice.currency)})`, value: 'total' as const },
      // Con ítems copiados, el paso siguiente es su editor.
      { name: state.items ? 'Parcial (cambiar los ítems)' : 'Parcial (ingresar monto)', value: 'parcial' as const },
    ],
    previous === undefined ? undefined : previous ? 'total' : 'parcial',
  );

  if (scope === BACK) {
    return BACK;
  }

  return scope === 'total' ? { annulsTotal: true, totalAmount: invoice.total } : { annulsTotal: false };
}

/** "Monto de la nota de crédito" o "de débito"; la pregunta sigue con la moneda si no es pesos. */
const noteAmountLabel = (state: Pick<NoteState, 'kind'>): string =>
  state.kind === 'debito' ? 'Monto de la nota de débito' : 'Monto de la nota de crédito';

/** "el total de la factura ($ 150.000)", o "del recibo": el monto de una nota que anula el asociado entero. */
function annulledTotal(state: NoteState, invoice: IssuedVoucher): string {
  return `el total ${isReceipt(state.invoiceKind) ? 'del recibo' : 'de la factura'} (${formatMoneyLabel(invoice.total, invoice.currency)})`;
}

/** El monto de la nota: en una NC sobre una factura en su moneda, no mas que su total (salvo que ajuste otra NC). */
function validateNoteAmount(state: NoteState): (value: string) => string | true {
  const invoice = state.invoice;
  // En pesos sobre un comprobante en otra moneda los totales no se comparan: ni tope.
  const inInvoiceCurrency = state.currency !== 'pesos';

  return (value) => {
    const valid = validateAmount(value);

    if (valid !== true || state.kind !== 'credito' || !invoice || !inInvoiceCurrency || isOverCreditNote(state)) {
      return valid;
    }

    return isCreditNoteOverTotal(parseAmountInput(value) ?? 0, invoice.total)
      ? creditNoteOverTotalHint(describeInvoice(state, invoice), invoice.total, invoice.currency)
      : true;
  };
}

/**
 * Pasos del flujo de notas; cada uno se puede deshacer con "Volver".
 *
 * @internal Exportado para los tests.
 */
export function noteSteps(
  session: InteractiveSession,
  // El de la config; sin el, se elige despues del comprobante (TUI-38).
  pointOfSale: number | undefined,
  // De credito o de debito, como `kind` del estado inicial: la etiqueta del monto en "¿Qué datos cambiamos?" sale de aca.
  kind: NoteKind,
  retry: AmountCurrencyRetry<NoteState> = noteAmountRetry(session),
  // Los asociados guardados que la vista previa ya verifico en ARCA (`previewNote`).
  verified: VerifiedInvoices = new WeakMap(),
  chosen?: ChosenNoteVoucher,
): Array<WizardStep<NoteState>> {
  const { config } = session.runtime;
  // Uno por flujo, como en la factura (CLIENTES-1 PR 4): "Cliente guardado" en las notas por período.
  const clients = assistantClients(config);
  const savedItems = assistantItems(config);
  const exportPointOfSale: ChosenExportPointOfSale = {};
  const officialExchangeRate = officialExchangeRateLoader(session);
  const exchangeRateSuggestion = exchangeRateSuggestionLoader(config, officialExchangeRate);
  const advancedOf = (state: NoteState): AdvancedOptions => state.advanced ?? initialAdvancedOptions(config);
  const pointOfSaleOf = (state: NoteState) => notePointOfSale(state, pointOfSale);
  // Las varias alícuotas de la nota van aparte de los opcionales.
  const noteItemsFit = (state: NoteState): boolean =>
    itemsFit({ ...advancedOf(state), ivaRateAmounts: state.ivaRateAmounts ?? advancedOf(state).ivaRateAmounts });
  const ruleEnv = (state: NoteState) => noteRuleEnv(session, pointOfSaleOf(state));
  const rules = (state: NoteState) => noteRuleScope(state, ruleEnv);
  const noteRule = (
    field: string,
    validate: (value: string) => string | true,
    answer: (value: string) => Partial<NoteState>,
  ) => noteRuleValidator(ruleEnv, field, validate, answer);
  const consumerAmount = (state: NoteState) => ({
    ...noteCurrency(state, advancedOf(state)),
    billingDate: advancedOf(state).billingDate,
    totalAmount: state.totalAmount,
  });
  const optionals = billingOptionalsGroup<NoteState>({
    context: (state) => ({
      concept: state.concept ?? 'servicios',
      // Sobre una factura de ARCA el receptor es el suyo: sus datos solo se piden desde el tope. El receptor sale de la
      // factura o se pregunta: si cambia, el documento escrito antes se olvida.
      consumer: consumerContext({
        amount: consumerAmount(state),
        documentType: state.documentType,
        offered: asksOwnNoteData(state),
        receiver: noteReceiverKey(state),
      }),
      defaultIvaRate: defaultIvaRate(config, state.ivaRate),
      hidden: hiddenNoteOptions(state),
      exchangeRateSuggestion,
      itemized: state.items !== undefined,
      rules: rules(state),
      // El cliente guardado solo en una nota por período.
      savedClientPdf: isPeriodNote(state)
        ? savedClientPdfOf(
            state,
            noteKindChoices(state.kind ?? 'credito', requireStepValue(state.invoiceKind, 'invoiceKind')),
            config,
          )
        : undefined,
      voucherKind: noteKindChoices(state.kind ?? 'credito', requireStepValue(state.invoiceKind, 'invoiceKind')),
    }),
    name: 'avanzadas',
    read: advancedOf,
    write: (advanced) => ({ advanced }),
  });
  // Lo que se edita desde "¿Emitimos?" (TUI-29): todo menos el asociado (el tipo, como se asocia, la factura y su
  // fecha), y de los datos que salen de la factura, solo la condicion frente al IVA (la moneda, la alicuota y la
  // anulacion, no).
  const period: StepEdit<NoteState> = {
    describe: (state) => `${state.periodFrom ?? ''} al ${state.periodTo ?? ''}`,
    id: 'periodo',
    label: 'Período asociado',
  };
  // "Total o parcial" y el monto, un solo dato: si se editaran por separado, el monto quedaria con el alcance viejo.
  const amount = amountEdit<NoteState>(
    noteAmountLabel({ kind }),
    (state) => noteCurrency(state, advancedOf(state)).currencyCode,
    (state) => (state.annulsTotal && state.invoice ? annulledTotal(state, state.invoice) : undefined),
  );
  const consumer = consumerEdit<NoteState>(advancedOf);
  const steps: Array<WizardStep<NoteState>> = [
    {
      name: 'tipo-factura',
      skip: () => chosen !== undefined,
      run: (state, { previous }) => askAssociatedKind(session, state, previous?.invoiceKind, exportPointOfSale),
    },
    // Sin punto de venta en la config, despues del comprobante: la nota E lo pide de su lista, adentro de su asistente.
    pointOfSaleStep<NoteState>(session, pointOfSale),
    {
      // "A una factura" o "A un recibo", segun el asociado.
      dependsOn: ['tipo-factura'],
      name: 'asociacion',
      run: async (state, { previous }) => {
        const target = await chooseStep(
          '¿A qué la asociamos?',
          [
            {
              description: 'Elegís una de las últimas emitidas o la ingresás a mano',
              name: isReceipt(state.invoiceKind) ? 'A un recibo' : 'A una factura',
              value: 'factura' as const,
            },
            {
              // No "todo el mes": el periodo no puede terminar despues de la fecha de la nota (10208, REV-71).
              description: 'Por ejemplo, un descuento sobre lo facturado en un período, hasta la fecha de la nota',
              name: 'A un período',
              value: 'periodo' as const,
            },
          ],
          previous?.target,
        );

        return target === BACK ? BACK : { target };
      },
      // ARCA no acepta periodo asociado en notas FCE (10196); una nota sobre otra nota ya eligio el comprobante.
      skip: (state) => Boolean(chosen) || Boolean(state.invoiceKind?.isElectronicCredit) || isOverNote(state),
    },
    {
      dependsOn: ['tipo-factura', 'punto-venta'],
      name: 'factura',
      run: async (state, { previous }) => {
        // Con el asociado ya elegido no hay lista a la que volver: se vuelve a donde se eligio.
        if (chosen && previous) {
          return BACK;
        }

        const invoiceKind = requireStepValue(state.invoiceKind, 'invoiceKind');
        const previousNumber = previous?.invoice?.number ?? previous?.otherSystemInvoice?.number;
        const picked = await pickNoteInvoice(withChosenPointOfSale(session, state.pointOfSale), {
          // Con un documento que ARCLI no maneja no se puede copiar el receptor: el selector lo dice y se elige otra.
          accept: ({ invoice }) => unsupportedDocumentNotice(invoice),
          chosen,
          // Los ítems solo los tiene lo guardado en esta computadora.
          complete: (invoice, records, at) =>
            completeWithSavedItems(invoice, records, { arcaType: invoiceKind.arcaType, pointOfSale: at }),
          message: `¿Sobre qué ${formatVoucherLabel(invoiceKind)}?`,
          pointOfSale: pointOfSaleOf(state),
          previous:
            previousNumber === undefined || previous?.invoicePointOfSale === undefined
              ? undefined
              : { number: previousNumber, pointOfSale: previous.invoicePointOfSale },
          voucherKind: invoiceKind,
        });

        if (picked === BACK) {
          return BACK;
        }

        if ('otherSystem' in picked) {
          return {
            invoice: undefined,
            invoicePointOfSale: picked.pointOfSale,
            invoiceSavedAt: undefined,
            items: undefined,
            otherSystemInvoice: picked,
          };
        }

        const { invoice } = picked;
        // La nota hereda de la factura el receptor, el concepto, la moneda y la alicuota (si se puede deducir). Uno
        // que no se puede copiar ya lo descarto el selector (`accept`).
        const copied = requireStepValue(copyNoteInvoice(invoice, invoiceKind.letter), 'la copia de la factura');

        const { limitation } = copyInvoiceAmounts(invoice, invoiceKind.letter);

        if (limitation) {
          writeTerminalOutput(
            noticePanel(`${limitation} La nota solo puede ser parcial; revisá la alícuota.`, 'warning'),
          );
        }

        return {
          ...copied,
          invoicePointOfSale: picked.pointOfSale,
          // Si salio de lo guardado en esta computadora, la vista previa lo verifica en ARCA (decision 11).
          invoiceSavedAt: picked.origin.kind === 'local' ? picked.origin.savedAt : undefined,
        };
      },
      // Si la vista previa encontro en ARCA el asociado guardado distinto, al rehacer el flujo (`previewNote`) todo lo
      // que se copio de el sale de nuevo de lo de ARCA (decision 11).
      reapply: (state, previous) => {
        const arca = previous.invoice && verified.get(previous.invoice);

        return arca && arca !== previous.invoice && copyInvoiceReceiver(arca)
          ? noteInvoiceFromArca(previous, arca, requireStepValue(state.invoiceKind, 'invoiceKind').letter)
          : previous;
      },
      skip: isPeriodNote,
    },
    {
      // Las opciones son la moneda de la factura y pesos.
      dependsOn: ['factura'],
      name: 'moneda',
      run: async (state, { previous }) => {
        const invoice = requireStepValue(state.invoice, 'invoice');
        const currency = await chooseStep(
          '¿En qué moneda va la nota?',
          noteCurrencyChoices(invoice),
          previous?.currency ?? state.currency,
          undefined,
          { filter: true },
        );

        if (currency === BACK) {
          return BACK;
        }

        // Los ítems copiados tienen los precios en la moneda de la factura: en pesos no valen.
        return currency === 'pesos' ? { currency, items: undefined } : { currency };
      },
      // Solo sobre un comprobante en moneda extranjera; la de periodo elige la moneda en los opcionales.
      skip: (state) => Boolean(state.correction) || isPeriodNote(state) || !canChooseNoteCurrency(state.invoice),
    },
    // No posterior a la fecha de la nota (sin fecha, hoy), como `--afecha`. ARCA la pide para controlador fiscal y
    // FactuWeb (10211) y en FCE no se puede tomar de ARCA: siempre.
    dateStep<NoteState>({
      date: fieldLens('associatedDate'),
      dependsOn: ['tipo-factura', 'factura'],
      message: (state) => {
        const other = requireStepValue(state.otherSystemInvoice, 'otherSystemInvoice');

        return `Fecha ${withPreposition(requireStepValue(state.invoiceKind, 'invoiceKind'))} ${formatVoucherNumber(other.pointOfSale, other.number)}`;
      },
      name: 'fecha-asociado',
      skip: (state) => !state.otherSystemInvoice,
      validate: noteRule(
        'associatedVoucher.fecha',
        (date) => validateDate(date, new Date()),
        (value) => ({
          associatedDate: completeDateInput(value, new Date()),
        }),
      ),
      writes: ['associatedVoucher.fecha'],
    }),
    editable(
      dateStep<NoteState>({
        date: fieldLens('periodFrom'),
        message: 'Período desde',
        name: 'periodo-desde',
        skip: (state) => !isPeriodNote(state),
        validate: noteRule(
          'associatedPeriod.desde',
          (date) => validateDate(date, new Date()),
          (value) => ({
            periodFrom: completeDateInput(value, new Date()),
            periodTo: undefined,
          }),
        ),
        write: (periodFrom) => ({ invoice: undefined, invoicePointOfSale: undefined, periodFrom }),
        writes: ['associatedPeriod.desde'],
      }),
      period,
    ),
    // No antes del desde ni despues de la fecha de la nota (sin fecha, hoy): 10207 y 10208. Se edita junto con el desde.
    editable(
      dateStep<NoteState>({
        date: fieldLens('periodTo'),
        message: 'Período hasta',
        name: 'periodo-hasta',
        skip: (state) => !isPeriodNote(state),
        validate: noteRule(
          'associatedPeriod.hasta',
          (date) => validateDate(date, new Date()),
          (value) => ({ periodTo: completeDateInput(value, new Date()) }),
        ),
        writes: ['associatedPeriod.hasta'],
      }),
      period,
    ),
    ...receiverSteps<NoteState>({
      dependsOn: ['tipo-factura'],
      letter: (state) => state.invoiceKind?.letter ?? 'c',
      message: () => '¿A quién va la nota?',
      rules,
      savedClients: {
        clients,
        // Solo por período: sobre una factura, también de otro sistema, `--cliente` no va con el asociado.
        offered: isPeriodNote,
        voucherKind: (state) => state.invoiceKind && noteKindChoices(state.kind ?? 'credito', state.invoiceKind),
      },
      skip: (state) => !asksOwnNoteData(state),
    }).map((step) =>
      editable(
        // Un cliente guardado trae su moneda habitual a los opcionales; la alícuota tiene su pregunta.
        withHabitualAdvanced(step, {
          config,
          read: advancedOf,
          voucherKind: (state) => state.invoiceKind && noteKindChoices(state.kind ?? 'credito', state.invoiceKind),
        }),
        receiverEdit(),
      ),
    ),
    habitualReceiverStep<NoteState>(
      (state) => state.invoiceKind && noteKindChoices(state.kind ?? 'credito', state.invoiceKind),
    ),
    {
      // Otro cliente guardado (u otro receptor) vuelve a precargar el concepto.
      dependsOn: [habitualDependency('concepto')],
      edit: conceptEdit(),
      name: 'concepto',
      run: async (state, { previous }) => {
        const concept = await chooseStep(
          '¿Qué concepto ajusta la nota?',
          conceptChoices(),
          previous?.concept ?? habitualConcept(state) ?? config.conceptoPorDefecto,
        );

        return concept === BACK ? BACK : { concept };
      },
      skip: (state) => !asksOwnNoteData(state),
    },
    // Corrigiendo "de más" o "de menos" con una sola alícuota, se pregunta cuánto tendría que haber sido. Si no se
    // puede calcular, la nota sigue como siempre, sin los ítems de la factura (que son por el total).
    ((step: WizardStep<NoteState>): WizardStep<NoteState> => ({
      ...step,
      auto: (state) =>
        state.invoice && canComputeDifference(state.invoice, state.invoiceKind?.letter ?? 'c')
          ? undefined
          : { annulsTotal: false, items: undefined },
    }))(
      expectedTotalStep<NoteState>({
        dependsOn: ['factura'],
        invoiced: (state) => {
          const invoice = requireStepValue(state.invoice, 'invoice');

          return { currency: invoice.currency, total: invoice.total };
        },
        note: (state) => state.kind ?? 'credito',
        skip: (state) => state.correction !== 'diferencia',
        write: (totalAmount) => ({ annulsTotal: false, items: undefined, totalAmount }),
      }),
    ),
    {
      // "Anular el total" muestra el total de la factura.
      dependsOn: ['factura'],
      // Corrigiendo algo que anula la factura, no se pregunta "¿Total o parcial?".
      auto: (state) =>
        state.correction === 'total'
          ? { annulsTotal: true, totalAmount: requireStepValue(state.invoice, 'invoice').total }
          : undefined,
      edit: amount,
      name: 'alcance',
      // Anular el total es anular el del asociado: si cambio por lo de ARCA (decision 11), el monto es el nuevo.
      reapply: (state, previous) =>
        previous.annulsTotal && state.invoice ? { annulsTotal: true, totalAmount: state.invoice.total } : previous,
      run: (state, { previous }) => askAnnulScope(state, previous?.annulsTotal),
      skip: (state) => state.correction === 'diferencia' || !canAnnulTotal(state),
    },
    // El tope de la NC es el total de la factura, en su moneda.
    editable(
      amountStep<NoteState>({
        amount: fieldLens('totalAmount'),
        dependsOn: ['tipo-factura', 'factura', 'moneda'],
        // La de la factura (o pesos) o, en una de periodo, la de los opcionales, que la pueden cambiar despues.
        currency: (state) => noteCurrency(state, advancedOf(state)).currencyCode,
        items: {
          list: fieldLens('items'),
          offered: (state, latest) => noteItemsFit(state) && (!latest || noteItemsFit(latest)),
          voucherKind: (state) =>
            noteKindChoices(state.kind ?? 'credito', requireStepValue(state.invoiceKind, 'invoiceKind')),
          saved: savedItems,
        },
        label: noteAmountLabel,
        retry,
        skip: (state) =>
          state.annulsTotal === true ||
          (state.correction === 'diferencia' &&
            Boolean(state.invoice && canComputeDifference(state.invoice, state.invoiceKind?.letter ?? 'c'))),
        validate: (state) => billingAmountValidator(rules(state), validateNoteAmount(state)),
        write: (totalAmount) => ({ annulsTotal: false, totalAmount }),
        writes: ['totalAmount'],
      }),
      amount,
    ),
    // Desde el tope, el documento del consumidor final, si el total en pesos ya se sabe. Como con flags, tambien en
    // una nota sobre una factura a consumidor final (por ejemplo, una de debito mas grande que la factura).
    ...consumerIdentificationSteps(optionals, { amount: consumerAmount, name: 'cf' }).map((step) =>
      editable(step, consumer),
    ),
    // Las opciones son las de la letra, y la marcada sale del padron con el CUIT (de la factura o escrito). ARCA no
    // devuelve la condicion IVA de la factura, asi que se pregunta.
    editable(
      receiverIvaStep<NoteState>({
        dependsOn: ['tipo-factura', 'factura', 'receptor', 'documento'],
        letter: (state) => state.invoiceKind?.letter ?? 'c',
        session,
      }),
      ivaConditionEdit(),
    ),
    // La deducida de la factura es la que arranca marcada; el texto cambia si la nota es de periodo. Con "Varias
    // alícuotas", cada una con su monto; si la factura tiene varias, arranca con las suyas.
    ...ivaRateSteps<NoteState>({
      amounts: fieldLens('ivaRateAmounts'),
      currency: (state) => noteCurrency(state, advancedOf(state)).currencyCode,
      dependsOn: ['tipo-factura', 'asociacion', 'factura', habitualDependency('alicuotaIva')],
      // La deducida, la habitual del cliente guardado o, como el CLI sin `--alicuota`, la de la config o 21%.
      initial: (state) => state.ivaRate ?? habitualIvaRate(state, state.invoiceKind) ?? defaultIvaRate(config),
      message: (state) => (asksOwnNoteData(state) ? 'Alícuota de IVA:' : 'Alícuota de IVA del comprobante:'),
      name: 'alicuota',
      rate: fieldLens('ivaRate'),
      single: (state) => state.items !== undefined,
      // En la C no hay IVA; si la factura deja deducir la alicuota, o se anula entera con las suyas, no se pregunta.
      skip: (state) =>
        Boolean(state.invoiceKind && !discriminatesIva(state.invoiceKind.letter)) ||
        (!asksOwnNoteData(state) &&
          (Boolean(state.ivaRate) || (state.annulsTotal === true && Boolean(state.ivaRateAmounts?.length)))),
      // "Usar como monto total": el de la nota es la suma, distinto del de la factura, así que no la anula entera.
      proposeTotal: (_state, mark) =>
        mark === undefined ? { useRatesTotal: undefined } : { annulsTotal: false, useRatesTotal: mark },
      taxedTotal: (state) => ({ ...advancedOf(state), totalAmount: state.totalAmount }),
      // El total nuevo no puede pasar el tope de la nota de crédito.
      totalProblem: (state, total) => {
        const problem = billingAmountValidator(rules(state), validateNoteAmount(state))(amountInputText(total) ?? '');

        return problem === true ? undefined : problem;
      },
    }),
    {
      // Es sobre la factura elegida.
      dependsOn: ['factura'],
      name: 'anulacion',
      run: async (_state, { previous }) => {
        const cancellation = await chooseStep(
          '¿El comprador rechazó la factura?',
          [actionChoice('check', 'Sí, es una nota de anulación', true), actionChoice('cross', 'No', false)],
          previous?.cancellation,
        );

        return cancellation === BACK ? BACK : { cancellation };
      },
      // Solo pregunta si el asociado deja elegir (una NC FCE sobre la factura).
      skip: (state) => !state.invoiceKind?.isElectronicCredit || requiredNoteCancellation(state) !== undefined,
    },
    editable(billingOptionalsStep(optionals), optionalsEdit(optionals)),
    // En una de periodo la moneda se elige en los opcionales: recien ahi se sabe si el total llega al tope.
    ...consumerIdentificationSteps(optionals, {
      amount: consumerAmount,
      name: 'cf-final',
      official: officialExchangeRate,
    }).map((step) => editable(step, consumer)),
    // El pasaporte puede ser el del receptor o el del consumidor final: va cuando ya se sabe.
    passportNameStep<NoteState>({
      answer: (passportName) => ({ passportName }),
      dependsOn: ['factura', 'receptor', 'documento'],
      letter: (state) => state.invoiceKind?.letter ?? 'c',
      optionals: 'avanzadas',
    }),
  ];

  // La nota E tiene su propio asistente: despues del selector, ningun paso de A, B y C aplica.
  return withFinalizeNotice(
    steps.map((step, index) =>
      index === 0 ? step : { ...step, skip: (state) => Boolean(state.exported) || Boolean(step.skip?.(state)) },
    ),
  );
}

/** El punto de venta de la nota: el elegido en el flujo o el de la config. */
function notePointOfSale(state: NoteState, configured: number | undefined): number {
  return requireStepValue(state.pointOfSale ?? configured, 'pointOfSale');
}

/** La moneda nueva del monto si los opcionales la cambiaron (en una nota por periodo). */
function noteAmountRetry(session: InteractiveSession): AmountCurrencyRetry<NoteState> {
  return amountCurrencyRetry<NoteState>((state) => noteFinalCurrency(state, session.runtime));
}

/** Lo que las reglas de la nota toman de la sesion: el emisor, el punto de venta y hoy (cuando se pregunta). */
function noteRuleEnv(session: InteractiveSession, pointOfSale: number): NoteRuleEnv {
  return { ...noteInputEnv(session, pointOfSale), today: formatDateAsArcaDate(new Date()) };
}

/**
 * El emisor y el punto de venta de la sesion, para la entrada de la nota.
 *
 * @internal Exportado para los tests.
 */
export function noteInputEnv(session: InteractiveSession, pointOfSale: number): NoteInputEnv {
  return { config: session.runtime.config, issuerCuit: session.runtime.cuit, pointOfSale };
}

/** Devuelve BACK si se vuelve desde la primera pregunta: con `chosen`, a donde se eligio el asociado. */
export async function runNoteFlow(
  session: InteractiveSession,
  kind: NoteKind,
  chosen?: ChosenNoteVoucher,
  // Corregir una factura: cómo sale la nota y qué avisarle a quien la abrió.
  options: { readonly correction?: NoteState['correction']; readonly followUp?: EmissionFollowUp<NoteState> } = {},
): Promise<Back | void> {
  const configured = configuredPointOfSale(session);
  // La moneda de los opcionales solo se usa en las de periodo; las de una factura van en la de la factura o en pesos.
  const retry = noteAmountRetry(session);
  const verified: VerifiedInvoices = new WeakMap();
  // Esc en "¿Emitimos?" vuelve a la ultima pregunta (TUI-15). La nota E ya paso por su propia vista previa.
  const emission = emissionStep<NoteState, BillingPreviewItem>(
    (state, context) =>
      state.exported
        ? undefined
        : previewNote(
            withChosenPointOfSale(session, state.pointOfSale),
            notePointOfSale(state, configured),
            verifiedNoteState(state, verified),
            context,
            verified,
            chosen !== undefined,
          ),
    { fixed: 'asociado', followUp: options.followUp },
  );

  const state = await runWizard(
    noteSteps(session, configured, kind, retry, verified, chosen),
    {
      advanced: initialAdvancedOptions(session.runtime.config),
      kind,
      ...(options.correction ? { correction: options.correction } : {}),
      ...(chosen ? { invoiceKind: chosen.voucherKind, target: 'factura' as const } : {}),
    },
    undefined,
    {
      confirm: emission.confirm,
      // Las reglas sobre la nota final: si una falla, vuelve a la pregunta que escribe el campo.
      finalize: retry.finalize(
        expectedTotalFinalize(
          totalProposal(
            (current: NoteState) => {
              const advanced = current.advanced ?? initialAdvancedOptions(session.runtime.config);

              return {
                currency: noteCurrency(current, advanced).currencyCode,
                input: { ...advanced, ivaRateAmounts: current.ivaRateAmounts, totalAmount: current.totalAmount },
                mark: current.useRatesTotal,
                validate: (total: number) =>
                  billingAmountValidator(
                    noteRuleScope(current, (scoped) => noteRuleEnv(session, notePointOfSale(scoped, configured))),
                    validateNoteAmount(current),
                  )(amountInputText(total) ?? ''),
              };
            },
            noteFinalize((current) => noteRuleEnv(session, notePointOfSale(current, configured))),
          ),
          { invoicedTotal: (current) => current.invoice?.total, note: () => kind },
        ),
      ),
    },
  );

  if (!state) {
    return BACK;
  }

  if (!state.exported) {
    // Solo en las de período: en una sobre una factura el receptor sale del asociado (CLIENTES-1 PR 5).
    if (isPeriodNote(state)) {
      await offerSavingClient(session.runtime, emission.emitted(), activeSavedClient(state) !== undefined);
    }

    await offerSavingPointOfSale(withChosenPointOfSale(session, state.pointOfSale), emission.authorized());
  }
}

/**
 * El asociado guardado ya verificado en ARCA en este flujo, con lo que vale: el mismo si coincidio, el de ARCA si no.
 * Por el objeto de la factura elegida: al editar otros datos no se vuelve a consultar; al elegir otra, si.
 *
 * @internal Exportado para los tests.
 */
export type VerifiedInvoices = WeakMap<IssuedVoucher, IssuedVoucher>;

/** La nota con su asociado ya verificado y que coincidio con ARCA: sin marca de guardado, no se vuelve a consultar. */
function verifiedNoteState(state: NoteState, verified: VerifiedInvoices): NoteState {
  return state.invoice && verified.get(state.invoice) === state.invoice
    ? { ...state, invoiceSavedAt: undefined }
    : state;
}

/**
 * Rehacer la nota con el asociado de ARCA (`{ edit }`, ver `previewNote`). No marca nada: lo copiado del asociado se
 * recompone sin preguntar (los `reapply` de "factura" y "alcance"), y si ARCA tiene otro receptor, el `dependsOn` de la
 * condicion frente al IVA la vuelve a preguntar. Si ARCA trae un receptor con un documento que
 * ARCLI no maneja, no se puede: lo avisa, como al elegir una factura asi, y vuelve a la ultima pregunta. Con `reopen`
 * (Esc en la primera pregunta de la nota rehecha), el asistente volvio a lo guardado: lo avisa y vuelve a la ultima
 * pregunta; al seguir, se rehace de nuevo. Nunca se emite lo guardado, y cada vuelta la decide quien emite.
 */
function redoWithArca(
  arca: IssuedVoucher,
  invoiceKind: VoucherKindDefinition,
  pointOfSale: number,
  context?: EmissionContext<BillingPreviewItem>,
  // El asociado vino elegido de afuera: no hay pregunta a la que volver para elegir otro.
  chosen = false,
): Back | { readonly edit: readonly string[] } {
  const unsupported = unsupportedDocumentNotice(arca);

  if (unsupported !== undefined) {
    writeTerminalOutput(noticePanel(unsupported, 'warning'));

    return BACK;
  }

  if (context?.reopen) {
    writeTerminalOutput(
      noticePanel(
        `Para seguir con ${formatVoucherWithArticle(invoiceKind)} ${formatVoucherNumber(pointOfSale, arca.number)} como la tiene ARCA, respondé lo que cambió.${chosen ? '' : ` Para elegir otra, volvé hasta "¿Sobre qué ${formatVoucherLabel(invoiceKind)}?".`}`,
        'info',
      ),
    );

    return BACK;
  }

  return { edit: [] };
}

/**
 * La vista previa y la emision de una nota A, B, C o FCE. Si el asociado salio de lo guardado en esta computadora,
 * antes se verifica en ARCA (decision 11). Si coincide, sigue. Si ARCA no responde, sigue con lo guardado y lo avisa.
 * Si difiere en algo que la nota usa, vale ARCA: lo avisa, se guarda y la nota se rehace desde el asociado de ARCA
 * (`{ edit }`): lo copiado de el (receptor, concepto, alicuota deducida y el total si se anula entero) sale de ARCA, y
 * lo que eligio quien emite se mantiene y lo controla la vista previa, salvo la condicion frente al IVA de un receptor
 * que cambio, que se vuelve a preguntar.
 */
async function previewNote(
  session: InteractiveSession,
  pointOfSale: number,
  state: NoteState,
  context: EmissionContext<BillingPreviewItem>,
  verified: VerifiedInvoices,
  chosen: boolean,
): ReturnType<typeof previewAndEmit> {
  const env = noteInputEnv(session, pointOfSale);
  const read = noteReadAssociated(state, env);
  const stored = read && 'voucher' in read && read.stored ? read : undefined;
  const storedInvoice = state.invoice;
  const invoiceKind = state.invoiceKind;
  const known = storedInvoice && verified.get(storedInvoice);

  // Ya se encontro distinto en ARCA, pero llega lo guardado: lo guardado nunca se emite. No hay vuelta sin fin: al
  // rehacer, el `reapply` de "factura" pone el de ARCA, que no es clave de `verified`; y si coincidio, `known` es el mismo.
  if (storedInvoice && known && known !== storedInvoice && invoiceKind) {
    return redoWithArca(known, invoiceKind, state.invoicePointOfSale ?? pointOfSale, context, chosen);
  }

  // Con `reopen` se reusa la vista previa de antes (TUI-29): no se vuelve a consultar ARCA.
  if (!stored || !storedInvoice || !invoiceKind || (context.reopen && context.previewed)) {
    return previewAndEmit(session, buildNoteInput(state, env), read, context, activeSavedClient(state));
  }

  const result = await waitForArca(
    'Consultando ARCA...',
    (_signal, setText) =>
      verifyStoredAssociated({
        gateway: session.historyGateway,
        read: stored,
        records: openLocalVoucherRecords(session.runtime, { onWaiting: () => setText(LOCAL_RECORDS_BUSY_TEXT) }),
      }),
    { pending: true },
  );

  // Entre preguntas: un solo aviso corto, con un párrafo por texto, aunque sean dos.
  const verification = result.verification ? describeAssociatedVerification(result.verification) : [];

  if (verification.length > 0) {
    writeTerminalOutput(noticePanel(verification.join('\n\n'), 'warning'));
  }

  writeLocalDataNotices(
    describeLocalLookup(result.local ?? {}, {
      environment: session.runtime.environment,
      pointOfSale: stored.pointOfSale,
      shortcut: invoiceKind.shortcut,
    }),
  );

  if (result.verification?.kind === 'replaced' && result.read && 'voucher' in result.read) {
    verified.set(storedInvoice, result.read.voucher);

    return redoWithArca(result.read.voucher, invoiceKind, stored.pointOfSale);
  }

  const next = noteWithVerifiedAssociated(state, result);

  if (next.invoiceSavedAt === undefined) {
    verified.set(storedInvoice, storedInvoice);
  }

  return previewAndEmit(session, buildNoteInput(next, env), result.read, context, activeSavedClient(next));
}

/** `de la factura C`, `del recibo C`: para "Fecha de…". */
function withPreposition(invoiceKind: VoucherKindDefinition): string {
  const named = formatVoucherWithArticle(invoiceKind);

  return named.startsWith('el ') ? `del ${named.slice(3)}` : `de ${named}`;
}
