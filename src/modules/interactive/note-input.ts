import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import type { AssociatedPointOfSaleOrigin, ReadAssociated } from '../billing/billing.associated-lookup';
import type { VerifiedAssociated } from '../billing/billing.associated-verify';
import { resolveRequiredCancellation } from '../billing/billing.associated-vouchers';
import type { BillingItem } from '../billing/billing.items';
import { BILLING_RULES, type BillingRuleContext } from '../billing/billing.rules';
import { type BillingCommandInput, billingCommandSchema } from '../billing/billing.schemas';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { isAmbiguousShortcut } from '../catalog/voucher-kind-map';
import type { BillingConcept } from '../catalog/voucher-values';
import type { ArcliConfig } from '../config/config.schemas';
import type { IssuedVoucher } from '../vouchers/voucher-history';

import type { CopyableInvoice } from './billing-items';
import { type AdvancedOptions, type BillingRuleScope, initialAdvancedOptions } from './billing-optionals';
import { noteKindChoices } from './choices';
import { resolveReceiverIdentity } from './consumer-identification';
import { habitualInputFields, hasHabitualIvaRate } from './habitual-prefill';
import { copyInvoiceAmounts, copyInvoiceReceiver } from './invoice-copy';
import { explicitIvaRate } from './iva-rate';
import { type NoteCurrency, resolveNoteCurrency } from './note-currency';
import { type PassportName, type ReceiverFromPadron, receiverInputFields } from './receiver-document';
import { rulesFinalize, ruleValidator } from './rule-validator';
import { activeSavedClient, type SavedClientChoice } from './saved-client-choice';
import { amountCurrencyFinalize } from './steps/amount';
import { requireStepValue, type WizardFinalize } from './wizard';

export type NoteKind = 'credito' | 'debito';

/**
 * Un comprobante ingresado a mano que ARCA no tiene, en un punto de venta que no es de web service (o que no se pudo
 * clasificar): de Comprobantes en linea, de un controlador fiscal o de otro sistema. Igual sirve de asociado de una
 * nota, pero sus datos no se pueden copiar (ver `checkAssociatedInArca`).
 */
export interface OtherSystemInvoice {
  readonly number: number;
  readonly origin: Exclude<AssociatedPointOfSaleOrigin, 'web-service'>;
  readonly otherSystem: true;
  readonly pointOfSale: number;
  /** El motivo, si ARCA contesto con un error en lugar de decir que no existe. */
  readonly queryReason?: string;
}

/** Lo que responde quien emite una nota de credito o debito A, B, C o FCE. */
export interface NoteState {
  /** Fecha, fechas de servicio y vencimiento; en las de periodo, la moneda, y en las parciales, exento y no gravado. */
  readonly advanced?: AdvancedOptions;
  /** La moneda en que se escribio el monto: si los opcionales la cambian, `finalize` vuelve al monto (REV-74, #12). */
  readonly amountCurrency?: string;
  /** La fecha del asociado de otro sistema, que ARCA no tiene (`--afecha`). */
  readonly associatedDate?: string;
  readonly cancellation?: boolean;
  readonly concept?: BillingConcept;
  /** Corrigiendo una factura: la nota va por su total o por la diferencia, en su moneda. */
  readonly correction?: 'diferencia' | 'total';
  /** "De más" o "de menos": lo que tendría que haber sido la factura. */
  readonly expectedTotal?: number;
  /** Sobre un comprobante en moneda extranjera: en esa moneda o en pesos (diferencia de cambio). */
  readonly currency?: NoteCurrency;
  readonly documentNumber?: number;
  readonly documentType?: BillingCommandInput['documentType'];
  /** Anula la factura entera: la nota copia exento y no gravado. */
  readonly annulsTotal?: boolean;
  /** Se eligio una factura E: el asistente de la nota E ya corrio y el resto de los pasos no aplica. */
  readonly exported?: boolean;
  readonly invoice?: IssuedVoucher;
  /**
   * Si `invoice` salió de lo guardado en esta computadora, cuándo se guardó (ISO UTC): la vista previa lo verifica en
   * ARCA (LIBRO-1 PR 3b, decisión 11). Sin definir si vino de ARCA.
   */
  readonly invoiceSavedAt?: string;
  /** El tipo del asociado: una factura, un recibo u otra nota de la misma letra. */
  readonly invoiceKind?: VoucherKindDefinition;
  /** Punto de venta de la factura asociada; ingresada a mano puede no ser el configurado. */
  readonly invoicePointOfSale?: number;
  readonly ivaCondition?: BillingCommandInput['ivaCondition'];
  readonly receiver?: ReceiverFromPadron;
  /** El cliente guardado de una nota por período (CLIENTES-1 PR 4): vale mientras sea el receptor. */
  readonly savedClient?: SavedClientChoice;
  readonly ivaRate?: BillingCommandInput['ivaRate'];
  /**
   * Varias alicuotas con su monto (`--alicuota TASA:MONTO` repetido): las de la factura si tiene varias (al anularla
   * entera van esas) o las cargadas en "Alícuota de IVA" con "Varias alícuotas".
   */
  readonly ivaRateAmounts?: BillingCommandInput['ivaRateAmounts'];
  /** La marca de "Usar como monto total" en las alicuotas: la atiende `finalize`. No es de la entrada. */
  readonly useRatesTotal?: number;
  /** Credito o debito: viene del menu principal. */
  readonly kind?: NoteKind;
  /**
   * El asociado ingresado a mano que ARCA no tiene, de un punto de venta que no es de web service (Comprobantes en
   * linea, controlador fiscal): no hay de donde copiar sus datos, asi que se preguntan como en una de periodo.
   */
  readonly otherSystemInvoice?: OtherSystemInvoice;
  /** El nombre de un receptor con pasaporte, en la B (`passportNameStep`). */
  readonly passportName?: PassportName;
  readonly periodFrom?: string;
  readonly periodTo?: string;
  /** El punto de venta de la nota, elegido en el flujo porque la config no tiene uno (TUI-38). */
  readonly pointOfSale?: number;
  /** Sobre una factura de la lista o sobre un periodo (solo notas comunes). */
  readonly target?: 'factura' | 'periodo';
  readonly totalAmount?: number;
  /** Los ítems copiados o cargados en lugar del monto: `totalAmount` es su suma. */
  readonly items?: BillingItem[];
}

/** Lo que la entrada de la nota toma del emisor y de la config, como el CLI sin el flag. */
export interface NoteInputEnv {
  readonly config: Partial<Pick<ArcliConfig, 'emisor'>> &
    Pick<ArcliConfig, 'alicuotaPorDefecto' | 'cotizacionPorDefecto' | 'monedaPorDefecto'>;
  /** El CUIT emisor: el del asociado, que es del mismo emisor. */
  readonly issuerCuit: number;
  /** El punto de venta del flujo: el del asociado elegido de la lista, si no se ingreso a mano en otro. */
  readonly pointOfSale: number;
}

export const isPeriodNote = (state: Pick<NoteState, 'target'>): boolean => state.target === 'periodo';

/** Sin factura de ARCA de donde copiar receptor, concepto, moneda y alicuota: una de periodo o una de otro sistema. */
export const asksOwnNoteData = (state: Pick<NoteState, 'otherSystemInvoice' | 'target'>): boolean =>
  isPeriodNote(state) || Boolean(state.otherSystemInvoice);

/**
 * En FCE, la anulacion que exige el asociado: una nota sobre otra nota FCE es de anulacion, y una ND FCE sobre la
 * factura no lo es. Solo una NC FCE sobre la factura deja elegir.
 */
export function requiredNoteCancellation(state: Pick<NoteState, 'invoiceKind' | 'kind'>): boolean | undefined {
  const invoiceKind = state.invoiceKind;

  if (!invoiceKind?.isElectronicCredit) {
    return undefined;
  }

  return resolveRequiredCancellation(noteKindChoices(state.kind ?? 'credito', invoiceKind).family, invoiceKind.family);
}

/**
 * La moneda y la cotizacion de la nota. La de periodo o de otro sistema no tiene factura de donde copiarlas: van las
 * elegidas en los opcionales. Sobre un comprobante, las suyas o pesos.
 */
export function noteCurrency(
  state: NoteState,
  advanced: AdvancedOptions,
): Partial<Pick<BillingCommandInput, 'currencyCode' | 'exchangeRate' | 'exchangeRateSource' | 'sameCurrency'>> {
  if (asksOwnNoteData(state)) {
    return {
      currencyCode: advanced.currencyCode,
      exchangeRate: advanced.exchangeRate,
      exchangeRateSource: advanced.exchangeRateSource,
      sameCurrency: advanced.sameCurrency,
    };
  }

  const invoiceKind = state.invoiceKind;
  const copy = state.invoice && invoiceKind ? copyInvoiceAmounts(state.invoice, invoiceKind.letter) : undefined;

  return resolveNoteCurrency(copy, state.currency);
}

/**
 * La entrada del CLI con lo que respondio el usuario: de ella salen el comando equivalente y, con `prepareBillingInput`,
 * la solicitud a ARCA.
 */
export function buildNoteInput(state: NoteState, env: NoteInputEnv): BillingCommandInput {
  return billingCommandSchema.parse(noteInputFields(state, env));
}

/**
 * El asociado que el asistente ya leyo en ARCA (o que ARCA no tiene), para que la vista previa no lo consulte de nuevo.
 * Una nota de periodo no tiene.
 */
export function noteReadAssociated(
  state: NoteState,
  env: Pick<NoteInputEnv, 'pointOfSale'>,
): ReadAssociated | undefined {
  const { invoice, invoiceKind, invoicePointOfSale, otherSystemInvoice } = state;

  if (!invoiceKind) {
    return undefined;
  }

  const { arcaType } = invoiceKind;

  if (otherSystemInvoice) {
    const { number, origin, pointOfSale, queryReason } = otherSystemInvoice;

    return { arcaType, number, origin, pointOfSale, queryReason };
  }

  if (!invoice || isPeriodNote(state)) {
    return undefined;
  }

  const read = {
    arcaType,
    number: invoice.number,
    pointOfSale: invoicePointOfSale ?? env.pointOfSale,
    voucher: invoice,
  };

  return state.invoiceSavedAt === undefined ? read : { ...read, stored: { savedAt: state.invoiceSavedAt } };
}

/**
 * Lo que la nota copia del comprobante que ajusta, al elegirlo: el receptor y el concepto, el comprobante y la alícuota
 * deducida de sus importes. La moneda vuelve a elegirse. `undefined` si su tipo de documento no lo maneja ARCLI.
 */
export function copyNoteInvoice(
  invoice: CopyableInvoice,
  letter: VoucherKindDefinition['letter'],
):
  | Pick<
      NoteState,
      | 'concept'
      | 'currency'
      | 'documentNumber'
      | 'documentType'
      | 'invoice'
      | 'ivaCondition'
      | 'ivaRate'
      | 'ivaRateAmounts'
      | 'items'
    >
  | undefined {
  const receiver = copyInvoiceReceiver(invoice);
  const { ivaRate, ivaRateAmounts, limitation } = copyInvoiceAmounts(invoice, letter);
  const items = limitation ? undefined : invoice.savedItems;

  return receiver ? { ...receiver, currency: undefined, invoice, items, ivaRate, ivaRateAmounts } : undefined;
}

/**
 * La respuesta del paso del asociado con lo de ARCA en lugar de lo guardado, cuando la verificación encontró que no
 * coincidía (LIBRO-1 PR 3b, decisión 11): todo lo que ese paso copia sale de nuevo de ARCA, y ya sin la marca de
 * guardado. Si ARCA trae un documento que ARCLI no maneja, solo cambia el comprobante (la emisión lo valida).
 */
export function noteInvoiceFromArca(
  previous: Partial<NoteState>,
  arca: IssuedVoucher,
  letter: VoucherKindDefinition['letter'],
): Partial<NoteState> {
  // Los ítems copiados son los de lo guardado, que no coincidió.
  return {
    ...previous,
    ...(copyNoteInvoice(arca, letter) ?? { invoice: arca, items: undefined }),
    invoiceSavedAt: undefined,
  };
}

/**
 * La nota sin la marca de guardado si la verificación en ARCA coincidió: no se vuelve a verificar al editar. Si ARCA no
 * respondió o no lo tiene, igual: la próxima vista previa lo intenta de nuevo. Lo de ARCA distinto no pasa por acá:
 * se rehace el paso del asociado (`noteInvoiceFromArca`).
 */
export function noteWithVerifiedAssociated(state: NoteState, verified: VerifiedAssociated): NoteState {
  return verified.verification?.kind === 'matched' ? { ...state, invoiceSavedAt: undefined } : state;
}

/** Los campos de la entrada de la nota, sin validar: lo que leen las reglas mientras se pregunta. */
function noteInputFields(state: NoteState, env: NoteInputEnv): Partial<BillingCommandInput> {
  const invoiceKind = requireStepValue(state.invoiceKind, 'invoiceKind');
  const noteKind = noteKindChoices(state.kind ?? 'credito', invoiceKind);
  const invoice = state.invoice;
  const period = isPeriodNote(state);
  // Una nota va en la moneda de su factura o en pesos; si la anula entera, tambien copia exento y no gravado.
  const copy = !period && invoice ? copyInvoiceAmounts(invoice, invoiceKind.letter) : undefined;
  const advanced = state.advanced ?? initialAdvancedOptions(env.config);
  const receiver = resolveReceiverIdentity(state, advanced);
  const cuit = String(env.issuerCuit);
  // Con `--ac` solo no se sabría si es el A común o el sujeto a retención.
  const tipo = isAmbiguousShortcut(invoiceKind.arcaType, env.config.emisor?.facturaA)
    ? invoiceKind.arcaType
    : undefined;
  // El cliente guardado solo en una nota por período: sobre un asociado, el receptor es el del asociado.
  const receiverFields = receiverInputFields(period ? state : { ...state, savedClient: undefined }, receiver);
  const savedClient = receiverFields.savedClient ? activeSavedClient(state) : undefined;

  const fields = {
    ...noteCurrency(state, advanced),
    // La descripción y la condición de venta del cliente guardado (solo en una nota por período).
    // Con ítems, el detalle es el de ellos: la descripción no se usa.
    pdfDescription: period && !state.items ? advanced.pdfDescription : undefined,
    items: state.items,
    saleCondition: period ? advanced.saleCondition : undefined,
    associatedPeriod: period ? { desde: state.periodFrom, hasta: state.periodTo } : undefined,
    associatedVoucher: state.otherSystemInvoice
      ? {
          cuit,
          fecha: state.associatedDate,
          numero: state.otherSystemInvoice.number,
          puntoVenta: state.otherSystemInvoice.pointOfSale,
          shortcut: invoiceKind.shortcut,
          tipo,
        }
      : !period && invoice
        ? {
            cuit,
            fecha: formatArcaDateAsArgentineDate(invoice.date),
            numero: invoice.number,
            puntoVenta: state.invoicePointOfSale ?? env.pointOfSale,
            shortcut: invoiceKind.shortcut,
            tipo,
          }
        : undefined,
    billingDate: advanced.billingDate,
    cancellation: requiredNoteCancellation(state) ?? state.cancellation ?? false,
    concept: state.concept,
    documentNumber: receiver.documentNumber,
    documentType: receiver.documentType,
    exemptAmount: state.annulsTotal ? copy?.exemptAmount : advanced.exemptAmount,
    ivaCondition: receiver.ivaCondition,
    ...receiverFields,
    // Con una alícuota habitual, el 21% va escrito: sin `--alicuota`, `--cliente` pondría la del cliente.
    ...noteIvaRate(state, env, hasHabitualIvaRate(savedClient, noteKind)),
    shortcut: noteKind.shortcut,
    paymentDueDate: advanced.paymentDueDate,
    serviceEndDate: advanced.serviceEndDate,
    serviceStartDate: advanced.serviceStartDate,
    totalAmount: state.totalAmount,
    untaxedAmount: state.annulsTotal ? copy?.untaxedAmount : advanced.untaxedAmount,
  };

  return { ...fields, ...habitualInputFields(savedClient, noteKind, fields) };
}

/**
 * La alicuota de la nota: varias con su monto, o una tasa. Con una alícuota habitual, el 21% va escrito: sin
 * `--alicuota`, `--cliente` pondría la del cliente.
 */
function noteIvaRate(
  state: NoteState,
  env: NoteInputEnv,
  habitual: boolean,
): Pick<BillingCommandInput, 'ivaRate' | 'ivaRateAmounts'> {
  if (state.ivaRateAmounts?.length) {
    return { ivaRate: undefined, ivaRateAmounts: state.ivaRateAmounts };
  }

  return { ivaRate: habitual ? state.ivaRate : explicitIvaRate(state.ivaRate, env.config), ivaRateAmounts: undefined };
}

/**
 * Las reglas desde una pregunta de la nota (`ruleValidator`): la nota que se arma con lo respondido hasta ahi. `env` se
 * lee en cada validacion (hoy).
 */
export function noteRuleScope(state: NoteState, env: NoteRuleEnvOf): BillingRuleScope {
  const invoiceKind = requireStepValue(state.invoiceKind, 'invoiceKind');

  return {
    context: () => {
      const { issuerCuit, today } = env(state);

      return { emitterCuit: issuerCuit, today, voucherKind: noteKindChoices(state.kind ?? 'credito', invoiceKind) };
    },
    draft: (patch) => ({ ...noteInputFields(state, env(state)), ...patch }),
  };
}

/** Lo que las reglas de la nota toman del emisor y de la sesion, con hoy (yyyymmdd). */
export type NoteRuleEnv = NoteInputEnv & { readonly today: string };

/**
 * `NoteRuleEnv` leido en cada validacion (hoy), con la nota de ese momento: el punto de venta puede ser el elegido en el
 * flujo, despues del comprobante (TUI-38).
 */
export type NoteRuleEnvOf = (state: NoteState) => NoteRuleEnv;

/**
 * El validador de una pregunta de la nota antes de los opcionales (el periodo, la fecha de un asociado de otro
 * sistema): las reglas que leen `field`, con la nota armada con lo respondido y el candidato (`answer`). La fecha de la
 * nota todavia no se eligio: se compara contra la mas tardia que acepta ARCA (`undecidedBillingDate`). Si `finalize`
 * volvio aca (`retry`), no se eligio fecha de la nota (la pregunta de la fecha ya controla contra esta): va la de hoy,
 * y se compara exacto con ella, asi no se acepta otra vez la misma respuesta (TUI-15).
 */
export function noteRuleValidator(
  env: NoteRuleEnvOf,
  field: string,
  validate: (value: string) => string | true,
  answer: (value: string) => Partial<NoteState>,
): (state: NoteState, retry?: boolean) => (value: string) => string | true {
  return (state, retry = false) =>
    ruleValidator<NoteState, BillingCommandInput, BillingRuleContext>({
      context: (current) => ({
        ...noteRuleScope(current, env).context(),
        undecidedBillingDate: !retry && !current.advanced?.billingDate,
      }),
      draft: (current, value) => noteInputFields({ ...current, ...answer(value) }, env(current)),
      field,
      rules: BILLING_RULES,
      validate,
    })(state);
}

/** `finalize` de la nota: las reglas sobre la nota final; si una falla, vuelve a la pregunta que escribe el campo. */
export function noteFinalize(env: NoteRuleEnvOf): WizardFinalize<NoteState> {
  const rules = rulesFinalize<NoteState, BillingCommandInput, BillingRuleContext>({
    context: (state) => noteRuleScope(state, env).context(),
    draft: (state) => (state.exported || !state.invoiceKind ? undefined : noteInputFields(state, env(state))),
    rules: BILLING_RULES,
  });

  return (state) =>
    (state.exported
      ? undefined
      : amountCurrencyFinalize(
          state.amountCurrency,
          noteFinalCurrency(state, env(state)),
          state.items !== undefined,
        )) ?? rules(state);
}

/** La moneda con que sale la nota: la de la factura (o pesos) o, en una de periodo, la de los opcionales. */
export function noteFinalCurrency(state: NoteState, env: Pick<NoteInputEnv, 'config'>): string | undefined {
  return noteCurrency(state, state.advanced ?? initialAdvancedOptions(env.config)).currencyCode;
}

/**
 * Quien es el receptor de la nota, como una clave: el de la factura de ARCA, o el que se pregunta en una de periodo o
 * sobre una factura de otro sistema (con el punto de venta y el numero escritos). Si cambia, los datos del consumidor
 * final escritos antes se olvidan.
 */
export function noteReceiverKey(
  state: Pick<NoteState, 'documentType' | 'invoice' | 'invoicePointOfSale' | 'otherSystemInvoice' | 'target'>,
): string {
  const other = state.otherSystemInvoice;
  const associated = other
    ? `otro:${other.pointOfSale}:${other.number}`
    : state.invoice
      ? `factura:${state.invoicePointOfSale}:${state.invoice.number}`
      : (state.target ?? '');

  return `${associated}|${state.documentType ?? ''}`;
}
