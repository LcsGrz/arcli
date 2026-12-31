import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { errorText } from '../../lib/files/file-error';
import { assertRules } from '../../lib/rules/rules';
import type { Clock } from '../../lib/time/clock';
import { conceptCode, documentTypeCode, ivaConditionCode } from '../catalog/arca-codes';
import { findArcaCurrency, resolveBillingCurrencyCode } from '../catalog/currency-codes';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { getVoucherKindByShortcut, voucherKindsOf } from '../catalog/voucher-kind-map';
import { formatNextVouchers, formatVoucherSubject } from '../catalog/voucher-names';
import { MISSING_POINT_OF_SALE_MESSAGE } from '../config/config.schemas';
import { unsentEmail } from '../email/email-request';
import type { SentVoucher } from '../emission/emission.errors';
import { createDryRunResponse } from '../emission/emission-result';
import { shouldEmit } from '../emission/emit-decision';
import { type BeforeSending, type SaveBeforeSending, sendVoucher } from '../emission/send-voucher';
import { evaluateFceObligation, type FceObligationGateway, shouldCheckFceObligation } from '../fce/fce-obligation';
import type { PadronGateway } from '../padron/padron';
import { voucherCommandType } from '../vouchers/voucher-fetch-command';
import type { IssuedVoucher } from '../vouchers/voucher-history';

import { resolveTaxAmounts, sumTaxAmounts } from './billing.amounts';
import { resolveAssociatedPeriod } from './billing.associated-period';
import { resolveAssociatedVouchers } from './billing.associated-vouchers';
import {
  assertCurrencyInTable,
  isForeignCurrency,
  needsOfficialExchangeRate,
  resolveBillingCurrencyFields,
  resolveSameCurrencyQuotationDate,
  totalInPesos,
  validateExchangeRateRange,
} from './billing.currency';
import { resolveBillingDateRange } from './billing.date-range';
import { futureDateWarnings, resolveBillingDate } from './billing.dates';
import { resolveElectronicCreditOptionals } from './billing.fce';
import { missingIvaReceiverMessage, validateIvaConditionForVoucher } from './billing.iva-receptor';
import { type PadronResolution, resolveIvaConditionFromPadron } from './billing.padron';
import { CONSUMER_IDENTIFICATION_THRESHOLD_RULE } from './billing.rules';
import { type BillingCommandInput, pointOfSaleLimitProblem } from './billing.schemas';
import {
  type BillingExecutionResult,
  type BillingGateway,
  type BillingRuntime,
  commandTypeOf,
} from './billing.types.internal';
import { validateDocumentIdentity, validateUncategorizedReceiver } from './billing.validation';
import { billingVoucherKind } from './billing.voucher-kind';
import { confirmedBillingResponse, mapBillingResponse } from './billing-response';
import type { UnnumberedVoucherRequest, VoucherRequest } from './voucher-request';

export interface BillingPreviewOptions {
  readonly input: BillingCommandInput;
  readonly runtime: BillingRuntime;
  readonly warnings?: readonly string[];
}

/** Las llamadas que emiten. */
export type BillingEmissionGateway = Pick<BillingGateway, 'createVoucher' | 'getNextVoucherNumber'>;

export interface BillingEmitOptions extends BillingPreviewOptions {
  readonly beforeSending?: BeforeSending;
  readonly gateway: BillingEmissionGateway;
  /**
   * La vista previa que se confirmo: se emite su payload tal cual, sin armarlo de nuevo con la fecha de ahora (ARQ-21),
   * y solo se pide el numero. Sin ella (`--emitir`, `--json`), se arma al emitir.
   */
  readonly preview?: Pick<BillingExecutionResult, 'payload'>;
  readonly saveBeforeSending?: SaveBeforeSending<VoucherRequest>;
  /**
   * El numero con que ya se mando, para reintentarlo: no se pide otro. ARCA no autoriza dos veces el mismo, asi que si la
   * solicitud anterior llega tarde sale una sola.
   */
  readonly voucherNumber?: number;
}

type ExchangeRateInput = Pick<
  BillingCommandInput,
  'billingDate' | 'currencyCode' | 'exchangeRate' | 'exchangeRateSource' | 'sameCurrency'
>;

function describeReceiver(input: BillingCommandInput): BillingExecutionResult['receiver'] {
  return { ivaConditionFromPadron: input.ivaConditionSource === 'padron', name: input.receiverName };
}

/** Con qué se lo nombra en los comandos sugeridos, si el atajo no alcanza: solo puede pasar con los A. */
function commandTypeFor(
  { arcaType, shortcut }: VoucherKindDefinition,
  { config }: BillingRuntime,
): Pick<BillingExecutionResult, 'commandType'> {
  if (voucherKindsOf(shortcut).length < 2) {
    return {};
  }

  const commandType = voucherCommandType(arcaType, config?.emisor?.facturaA);

  return commandType === shortcut ? {} : { commandType };
}

export interface BillingServiceOptions {
  readonly clock: Clock;
}

/**
 * Lo que muestra el resultado: la solicitud sin el numero, que va aparte.
 */
export const withoutNumber = ({
  CbteDesde: _from,
  CbteHasta: _to,
  ...payload
}: VoucherRequest): UnnumberedVoucherRequest => payload;

export class BillingService {
  private readonly clock: Clock;

  public constructor(options: BillingServiceOptions) {
    this.clock = options.clock;
  }

  /**
   * Una moneda que ARCLI no conoce se busca en la tabla de WSFEv1 antes de pedir su cotizacion: si no esta, es error
   * de entrada (10037). Las de `ARCA_CURRENCIES` no se consultan. Si la tabla no se puede leer, sigue: decide ARCA.
   */
  public async assertKnownCurrency(
    input: BillingCommandInput,
    gateway: Pick<BillingGateway, 'getCurrencyCodes'>,
  ): Promise<void> {
    const arcaCode = resolveBillingCurrencyCode(input.currencyCode);

    if (!gateway.getCurrencyCodes || !isForeignCurrency(input) || findArcaCurrency(arcaCode)) {
      return;
    }

    let table: readonly string[];

    try {
      table = await gateway.getCurrencyCodes();
    } catch {
      return;
    }

    assertCurrencyInTable({ arcaCode, requested: input.currencyCode, service: 'wsfe', table });
  }

  /** Completa la cotizacion oficial de ARCA si hace falta. Tambien la usa el asistente, con solo los datos de moneda. */
  public async resolveExchangeRate<I extends ExchangeRateInput>(
    input: I,
    gateway: Pick<BillingGateway, 'getQuotation'>,
  ): Promise<I> {
    if (!needsOfficialExchangeRate(input)) {
      return input;
    }

    const today = this.today();
    // Con --misma-moneda y una fecha pasada, ARCA exige la del dia habil anterior a esa fecha (10038).
    const quotationDate = input.sameCurrency
      ? resolveSameCurrencyQuotationDate(resolveBillingDate(input, today), today)
      : undefined;
    const currencyCode = resolveBillingCurrencyCode(input.currencyCode);

    return {
      ...input,
      exchangeRate: quotationDate
        ? await gateway.getQuotation(currencyCode, quotationDate)
        : await gateway.getQuotation(currencyCode),
      // Con --misma-moneda la oficial es obligatoria, no un default: no hace falta avisar.
      exchangeRateSource: input.sameCurrency ? undefined : 'arca',
    };
  }

  /**
   * Compara la cotizacion que paso el usuario (`--cm`, el JSON o la config) con la oficial de ARCA y frena si esta
   * fuera del rango de la 10119. Si la consulta falla devuelve el aviso y sigue: ARCA decide al emitir.
   */
  public async checkExchangeRateRange(
    input: BillingCommandInput,
    gateway: Pick<BillingGateway, 'getQuotation'>,
  ): Promise<string[]> {
    if (
      !isForeignCurrency(input) ||
      input.sameCurrency ||
      input.exchangeRateSource === 'arca' ||
      typeof input.exchangeRate !== 'number'
    ) {
      return [];
    }

    let official: number;

    try {
      official = await gateway.getQuotation(resolveBillingCurrencyCode(input.currencyCode));
    } catch (error) {
      const reason = error instanceof Error ? errorText(error).replace(/\.$/, '') : 'error desconocido';

      return [
        `No se pudo comparar la cotización con la oficial de ARCA: ${reason}. ARCA la rechaza si no está entre el 2 % y el 500 % de la oficial (error 10119).`,
      ];
    }

    validateExchangeRateRange(input, official);

    return [];
  }

  public async resolveIvaConditionFromPadron(
    input: BillingCommandInput,
    gateway: PadronGateway,
  ): Promise<PadronResolution> {
    return resolveIvaConditionFromPadron(input, gateway);
  }

  /**
   * La vista previa, sin hablar con ARCA: no recibe un gateway. Suma a los avisos el de la fecha futura, que sale de la
   * solicitud ya validada.
   */
  public preview(options: BillingPreviewOptions): BillingExecutionResult {
    const voucherKind = this.voucherKindOf(options.input);
    const payload = this.buildVoucherPayload(options.input, options.runtime, voucherKind);
    const futureDate = futureDateWarnings({
      code: 10016,
      next: formatNextVouchers(voucherKind),
      pointOfSale: payload.PtoVta,
      today: this.today(),
      voucherDate: payload.CbteFch,
    });

    return {
      dryRun: true,
      ...unsentEmail(options.input),
      environment: options.runtime.environment,
      payload,
      receiver: describeReceiver(options.input),
      ...(options.input.bankAccount ? { bankAccount: options.input.bankAccount } : {}),
      ...(options.input.items ? { items: options.input.items } : {}),
      ...(options.input.savedClient ? { savedClient: options.input.savedClient } : {}),
      response: createDryRunResponse(),
      voucherKind,
      warnings: [...(options.warnings ?? []), ...futureDate],
    };
  }

  /**
   * Emite siempre: si corresponde lo decide antes quien llama. Una entrada que no pide emitir es un error de programacion
   * de quien llama, no de quien factura: se frena aca, antes de pedir el numero.
   */
  public async emit(options: BillingEmitOptions): Promise<BillingExecutionResult> {
    if (!shouldEmit(options.input)) {
      throw new Error('BillingService.emit recibió una entrada que no pide emitir.');
    }

    const voucherKind = this.voucherKindOf(options.input);
    const payload = options.preview?.payload ?? this.buildVoucherPayload(options.input, options.runtime, voucherKind);

    // Resguardo: una nota FCE no llega a ARCA sin la fecha del asociado (10158). Sin `--afecha` la completa
    // checkAssociatedInArca antes de la vista previa; si quien llama no la consulto, se frena aca.
    if (voucherKind.isElectronicCredit && payload.CbtesAsoc?.some((associated) => !associated.CbteFch)) {
      throw new InputValidationError(
        `${formatVoucherSubject(voucherKind)} requiere la fecha del comprobante asociado. Usá \`--afecha <fecha>\`.`,
      );
    }

    // Fuera de `sendVoucher`: si falla la autenticacion o el pedido del ultimo numero, no se envio nada a ARCA
    // y el error sale tal cual (certificado, ARCA no disponible), sin sugerir que pudo emitirse.
    const voucherNumber =
      options.voucherNumber ?? (await options.gateway.getNextVoucherNumber(payload.PtoVta, payload.CbteTipo));
    const sent: SentVoucher = {
      arcaType: voucherKind.arcaType,
      environment: options.runtime.environment,
      pointOfSale: payload.PtoVta,
      shortcut: commandTypeOf({ ...commandTypeFor(voucherKind, options.runtime), voucherKind }),
      voucherNumber,
      ...(options.input.email ? { withEmail: true } : {}),
    };
    const request: VoucherRequest = { ...payload, CbteDesde: voucherNumber, CbteHasta: voucherNumber };
    const response = await sendVoucher({
      beforeSending: options.beforeSending,
      read: mapBillingResponse,
      request,
      saveBeforeSending: options.saveBeforeSending,
      send: (toSend) => options.gateway.createVoucher(toSend),
      sent,
    });

    return this.issuedResult(options, { payload, response, voucherNumber });
  }

  /**
   * El resultado de uno que se mando sin respuesta clara y que ARCA confirmo al consultar su numero: el mismo que habria
   * dado `emit`, con `notice` entre sus avisos.
   */
  public confirmedResult(
    options: Pick<BillingEmitOptions, 'input' | 'runtime' | 'warnings'>,
    confirmed: {
      readonly cae: string;
      readonly notice: string;
      readonly request: VoucherRequest;
      readonly voucher: IssuedVoucher;
    },
  ): BillingExecutionResult {
    const { request } = confirmed;
    const response = confirmedBillingResponse(confirmed.cae, confirmed.voucher);
    const result = this.issuedResult(options, {
      payload: withoutNumber(request),
      response,
      voucherNumber: request.CbteDesde,
    });

    return {
      ...result,
      warnings: [...(result.warnings ?? []), confirmed.notice],
      warningsOnEmission: [confirmed.notice],
    };
  }

  private issuedResult(
    { input, runtime, warnings = [] }: Pick<BillingEmitOptions, 'input' | 'runtime' | 'warnings'>,
    issued: Required<Pick<BillingExecutionResult, 'payload' | 'response' | 'voucherNumber'>>,
  ): BillingExecutionResult {
    const voucherKind = this.voucherKindOf(input);

    return {
      ...commandTypeFor(voucherKind, runtime),
      dryRun: false,
      ...unsentEmail(input),
      environment: runtime.environment,
      payload: issued.payload,
      receiver: describeReceiver(input),
      ...(input.bankAccount ? { bankAccount: input.bankAccount } : {}),
      ...(input.items ? { items: input.items } : {}),
      ...(input.savedClient ? { savedClient: input.savedClient } : {}),
      response: issued.response,
      voucherNumber: issued.voucherNumber,
      voucherKind,
      warnings,
    };
  }

  /**
   * Avisa si el comprobante elegido no coincide con el regimen FCE del receptor.
   * Es informativo: si ARCA no responde, devuelve el motivo como aviso y no frena la emision.
   */
  public async resolveFceWarnings(input: BillingCommandInput, gateway: FceObligationGateway): Promise<string[]> {
    const voucherKind = this.voucherKindOf(input);

    if (!shouldCheckFceObligation(input, voucherKind)) {
      return [];
    }

    const issueDate = resolveBillingDate(input, this.today());
    const amountInPesos = isForeignCurrency(input)
      ? totalInPesos(input.totalAmount, input.exchangeRate ?? 1)
      : input.totalAmount;

    try {
      const obligation = await gateway.getObligation(input.documentNumber, issueDate);

      return evaluateFceObligation(obligation, voucherKind, amountInPesos);
    } catch (error) {
      const reason = error instanceof Error ? errorText(error) : 'error desconocido';

      return [`No se pudo verificar el régimen FCE del receptor: ${reason}`];
    }
  }

  /**
   * Lo que se puede validar sin ARCA: el punto de venta y el documento del receptor. Va antes de WSAA, del padron y de
   * la cotizacion (`prepareBillingInput`), asi un dato mal escrito no se ve como un error de red (ERR-11). El padron y
   * el asociado no los completan. `buildVoucherPayload` los vuelve a controlar, por si quien llama no preparo la entrada.
   */
  public assertLocalFields(input: BillingCommandInput, runtime: BillingRuntime): void {
    this.requirePointOfSale(input, runtime);
    validateDocumentIdentity(input, this.voucherKindOf(input), {
      emitterCuit: runtime.cuit,
      today: this.today(),
    });
  }

  public buildVoucherPayload(
    input: BillingCommandInput,
    runtime: BillingRuntime,
    voucherKind = this.voucherKindOf(input),
  ): UnnumberedVoucherRequest {
    // Resguardo: un IVA receptor que esperaba al padron nunca llega a ARCA con el valor provisorio.
    if (input.ivaConditionSource === 'missing') {
      throw new InputValidationError(missingIvaReceiverMessage());
    }

    const pointOfSale = this.requirePointOfSale(input, runtime);
    const today = this.today();
    const dateRange = resolveBillingDateRange(input, voucherKind, today);
    const concept = conceptCode(input.concept);
    const documentType = documentTypeCode(input.documentType);
    const ivaCondition = ivaConditionCode(input.ivaCondition);
    const associatedVouchers = resolveAssociatedVouchers({
      billingDate: dateRange.billingDate,
      emitterCuit: runtime.cuit,
      input,
      requireVoucherKind: (shortcut) => this.requireVoucherKind(shortcut),
      today,
      voucherKind,
    });
    const currencyFields = resolveBillingCurrencyFields(input);
    const taxAmounts = resolveTaxAmounts(input, voucherKind, today);

    const documentNumber = validateDocumentIdentity(input, voucherKind, { emitterCuit: runtime.cuit, today });

    validateUncategorizedReceiver(input, voucherKind, taxAmounts.netAmount + taxAmounts.ivaAmount);
    validateIvaConditionForVoucher(input.ivaCondition, voucherKind);
    // RG 5700/2025, con la cotizacion ya resuelta: la misma regla que el asistente.
    assertRules([CONSUMER_IDENTIFICATION_THRESHOLD_RULE], input, {
      exchangeRate: currencyFields.MonCotiz,
      today,
      voucherKind,
    });

    const associatedPeriod = resolveAssociatedPeriod(input, voucherKind, dateRange.billingDate, today);
    const optionals = resolveElectronicCreditOptionals(input, voucherKind);

    return {
      CantReg: 1,
      CbteFch: dateRange.billingDate,
      CbteTipo: voucherKind.arcaType,
      Concepto: concept,
      CondicionIVAReceptorId: ivaCondition,
      DocTipo: documentType,
      FchServDesde: dateRange.serviceStartDate,
      FchServHasta: dateRange.serviceEndDate,
      FchVtoPago: dateRange.paymentDueDate,
      ImpIVA: taxAmounts.ivaAmount,
      ImpNeto: taxAmounts.netAmount,
      ImpOpEx: taxAmounts.exemptAmount,
      ImpTotConc: taxAmounts.untaxedAmount,
      ImpTotal: sumTaxAmounts(taxAmounts),
      ImpTrib: 0,
      MonCotiz: currencyFields.MonCotiz,
      MonId: currencyFields.MonId,
      PtoVta: pointOfSale,
      // El orden de las claves es el de `solicitud` en el JSON.
      ...(currencyFields.CanMisMonExt ? { CanMisMonExt: currencyFields.CanMisMonExt } : {}),
      ...(taxAmounts.iva ? { Iva: taxAmounts.iva } : {}),
      DocNro: documentNumber,
      ...(associatedVouchers ? { CbtesAsoc: associatedVouchers } : {}),
      ...(associatedPeriod ? { PeriodoAsoc: associatedPeriod } : {}),
      ...(optionals ? { Opcionales: optionals } : {}),
    };
  }

  /** Hoy en Argentina (yyyymmdd), leido en cada operacion. */
  today(): string {
    return formatDateAsArcaDate(this.clock.now());
  }

  private requirePointOfSale(input: BillingCommandInput, runtime: BillingRuntime): number {
    const pointOfSale = input.pointOfSale ?? runtime.pointOfSale;

    if (!pointOfSale) {
      throw new InputValidationError(MISSING_POINT_OF_SALE_MESSAGE);
    }

    // El de `--pv` lo frena la entrada; el de la config, aca.
    const problem = pointOfSaleLimitProblem('El punto de venta', pointOfSale, 10_004);

    if (problem) {
      throw new InputValidationError(problem);
    }

    return pointOfSale;
  }

  private voucherKindOf(input: BillingCommandInput): VoucherKindDefinition {
    return billingVoucherKind(input) ?? this.requireVoucherKind(input.shortcut);
  }

  private requireVoucherKind(shortcut: string): VoucherKindDefinition {
    const definition = getVoucherKindByShortcut(shortcut);

    if (!definition) {
      throw new InputValidationError(`El atajo "${shortcut}" no corresponde a un comprobante soportado.`);
    }

    return definition;
  }
}
