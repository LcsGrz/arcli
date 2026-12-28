import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import { expected } from '../../lib/objects/expected';
import { resolveBillingCurrencyCode } from '../catalog/currency-codes';
import { resolveSaleCondition } from '../catalog/sale-condition';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { discriminatesIva, getVoucherKindByShortcut } from '../catalog/voucher-kind-map';
import { type BillingIvaRate, DEFAULT_IVA_RATE } from '../catalog/voucher-values';
import { type ArcliConfig, MISSING_POINT_OF_SALE_MESSAGE } from '../config/config.schemas';
import type { NewPending, QueuedPending, SentPending } from '../pending/pending-store';
import { assertSchedulable, scheduledFrom } from '../pending/scheduled';
import { pendingErrorOf } from '../pending/unsent';
import { itemsToJson } from '../vouchers/voucher-item.json-input';
import { isoDate, toCents } from '../vouchers/voucher-record.values';

import { isForeignCurrency, needsOfficialExchangeRate } from './billing.currency';
import { resolveBillingDateRange } from './billing.date-range';
import { parseBillingDateInput } from './billing.dates';
import { usedDescription } from './billing.items';
import type { BillingJsonInput } from './billing.json-input';
import type { BillingCommandInput } from './billing.schemas';
import type { UnnumberedVoucherRequest, VoucherRequest } from './voucher-request';

/** La alícuota única con la que sale, también si es la general sin escribirla: después la config puede tener otra. */
function usedIvaRate({ ivaRate, ivaRateAmounts, shortcut }: BillingCommandInput): BillingIvaRate | undefined {
  const voucherKind = getVoucherKindByShortcut(shortcut);

  return (
    ivaRate ?? (voucherKind && discriminatesIva(voucherKind.letter) && !ivaRateAmounts ? DEFAULT_IVA_RATE : undefined)
  );
}

/** Todas las claves de `--cargar`: una nueva no compila hasta decidir qué se guarda de ella. */
type EveryKey = { readonly [K in keyof Required<BillingJsonInput>]: BillingJsonInput[K] };

/**
 * La entrada de A, B, C, FCE o un recibo con las claves de `--cargar`: leerla de nuevo da la misma solicitud, aunque
 * después cambien la config o los clientes guardados. Es el único lugar que hace esta conversión. No lleva:
 *
 * - `cliente` ni `cuenta`: van los datos que completaron, que con ellos serían dos receptores o dos cuentas;
 * - la cotización que dio ARCA: con otra fecha, se vuelve a consultar;
 * - el IVA receptor que falta (`missing`): el de la entrada es provisorio;
 * - `email` ni `asunto`: al reintentarlo no se manda ningún email (los de uno programado van en `contexto.programada`);
 * - `emitir` ni `previsualizar`: lo decide quien la vuelva a usar.
 */
function billingJsonInputFrom(
  input: BillingCommandInput,
  config: Pick<ArcliConfig, 'condicionVenta'>,
  puntoVenta: number,
): BillingJsonInput {
  const { associatedPeriod, associatedVoucher, saveClient } = input;

  return defined<EveryKey>({
    aliasCbu: input.cbuAlias,
    alicuotaIva: usedIvaRate(input),
    alicuotas: input.ivaRateAmounts?.map(({ amount, rate }) => ({ monto: amount, tasa: rate })),
    anulacion: input.cancellation || undefined,
    asunto: undefined,
    cbu: input.cbu,
    cliente: undefined,
    codigoMoneda: input.currencyCode,
    comprobanteAsociado:
      associatedVoucher &&
      defined({
        atajo: associatedVoucher.shortcut,
        cuit: associatedVoucher.cuit,
        fecha: associatedVoucher.fecha,
        numero: associatedVoucher.numero,
        puntoVenta: associatedVoucher.puntoVenta,
        tipo: associatedVoucher.tipo,
      }),
    concepto: input.concept,
    // La que salió, aunque sea de la config; `null` es sin condición, para que otra config no le ponga una.
    condicionVenta: resolveSaleCondition(input, config) ?? null,
    cotizacionMoneda: input.sameCurrency || input.exchangeRateSource === 'arca' ? undefined : input.exchangeRate,
    cuenta: undefined,
    descripcion: usedDescription(input),
    dia: input.dueDay,
    email: undefined,
    emitir: undefined,
    // Escrita pero vacía es la de hoy, con un aviso que ya salió.
    fechaComprobante: input.billingDate || undefined,
    guardarCliente: saveClient && (saveClient.alias ?? true),
    importeExento: input.exemptAmount,
    importeNoGravado: input.untaxedAmount,
    items: input.items && itemsToJson(input.items),
    ivaReceptor: input.ivaConditionSource === 'missing' ? undefined : input.ivaCondition,
    mismaMoneda: input.sameCurrency || undefined,
    // Con ítems es su suma: no van los dos.
    montoTotal: input.items ? undefined : input.totalAmount,
    numeroDocumento: input.documentNumber,
    pdf: input.pdf,
    periodoAsociado: associatedPeriod && defined({ desde: associatedPeriod.desde, hasta: associatedPeriod.hasta }),
    previsualizar: undefined,
    puntoVenta,
    receptorDomicilio: input.receiverAddress,
    receptorNombre: input.receiverName,
    servicioDesde: input.serviceStartDate,
    servicioHasta: input.serviceEndDate,
    tipoDocumento: input.documentType,
    transferencia: input.transferMode,
    vencimientoPago: input.paymentDueDate,
  });
}

type PendingConfig = Pick<ArcliConfig, 'condicionVenta'>;
type PendingBatch = NewPending['lote'];

/** Lo que va igual con la solicitud armada o sin ella. */
function pendingData(input: BillingCommandInput, config: PendingConfig, puntoVenta: number) {
  return {
    atajo: input.shortcut,
    contexto: defined({
      clienteId: input.savedClient?.id,
      condicionVenta: resolveSaleCondition(input, config),
      descripcion: usedDescription(input),
      receptorDomicilio: input.receiverAddress,
      receptorNombre: input.receiverName,
    }),
    entrada: billingJsonInputFrom(input, config, puntoVenta),
    puntoVenta,
    servicio: 'wsfe',
  } as const;
}

/** El pendiente de un comprobante de A, B, C, FCE o un recibo que se está por mandar. */
export function pendingFromBilling(options: {
  readonly config: PendingConfig;
  readonly input: BillingCommandInput;
  readonly lote?: PendingBatch;
  /** Lo que se manda, con su número. */
  readonly request: VoucherRequest;
}): SentPending {
  const { config, input, lote, request } = options;

  return {
    ...pendingData(input, config, request.PtoVta),
    lote,
    origen: 'emision',
    // Sin identificar (documento 0), no hay receptor para listar.
    receptor: request.DocNro === 0 ? undefined : String(request.DocNro),
    solicitud: request,
    tipo: request.CbteTipo,
  };
}

/**
 * La entrada con las fechas de `today` (yyyymmdd), completas: la del comprobante siempre; las demás, si se escribieron,
 * porque sin escribir salen de ella. `--dia` pasa a su vencimiento. Falla si alguna no es válida.
 */
function withFixedDates(
  input: BillingCommandInput,
  voucherKind: VoucherKindDefinition,
  today: string,
): BillingCommandInput {
  const { associatedPeriod, associatedVoucher } = input;
  const { billingDate, paymentDueDate } = resolveBillingDateRange(input, voucherKind, today);
  const fix = (value: string | undefined) =>
    value ? formatArcaDateAsArgentineDate(parseBillingDateInput(value, today)) : undefined;

  return {
    ...input,
    associatedPeriod: associatedPeriod && { desde: fix(associatedPeriod.desde), hasta: fix(associatedPeriod.hasta) },
    associatedVoucher: associatedVoucher && { ...associatedVoucher, fecha: fix(associatedVoucher.fecha) },
    billingDate: formatArcaDateAsArgentineDate(billingDate),
    dueDay: undefined,
    paymentDueDate:
      (input.paymentDueDate || input.dueDay) && paymentDueDate
        ? formatArcaDateAsArgentineDate(paymentDueDate)
        : undefined,
    serviceEndDate: fix(input.serviceEndDate),
    serviceStartDate: fix(input.serviceStartDate),
  };
}

/** Antes de consultar ARCA: lo que no se puede programar (`assertSchedulable`). */
export const assertSchedulableBilling = (input: BillingCommandInput, repeats: boolean, namesOptions = true): void =>
  assertSchedulable({
    namesOptions,
    date: input.billingDate,
    email: input.email,
    // Con `--misma-moneda` ARCA exige la suya (10038, WSFEv1 v4.8), y escrita ya es un error al leer la entrada.
    missingRate: !input.sameCurrency && needsOfficialExchangeRate(input),
    pdf: input.pdf,
    repeats,
    saveClient: input.saveClient,
    writtenRate: input.exchangeRate !== undefined && isForeignCurrency(input),
  });

/** El programado, desde su vista previa del día en que sale (`today`, yyyymmdd). */
export function scheduledFromBilling(options: {
  readonly config: PendingConfig;
  readonly input: BillingCommandInput;
  /** Todos los meses. */
  readonly repeats: boolean;
  readonly request: UnnumberedVoucherRequest;
  readonly today: string;
  readonly voucherKind: VoucherKindDefinition;
}): QueuedPending {
  const { config, repeats, request, today, voucherKind } = options;
  const input = withFixedDates(options.input, voucherKind, today);
  // El número se pide al emitir, y el programado no lo guarda.
  const sent = pendingFromBilling({ config, input, request: { ...request, CbteDesde: 1, CbteHasta: 1 } });

  return scheduledFrom(sent, { email: input, items: input.items, repeats });
}

/**
 * El pendiente de uno que no se llegó a mandar, sin solicitud: lo que solo sabe ARCA (la cotización, el número, la fecha
 * del asociado) no está y se pide al volver a usarla. Falla si a la entrada le falta algo que no depende de ARCA.
 */
export function unsentFromBilling(options: {
  readonly config: PendingConfig;
  /** Por qué no se mandó. */
  readonly error: unknown;
  readonly input: BillingCommandInput;
  readonly lote?: PendingBatch;
  /** El de la config, si la entrada no lo trae. */
  readonly pointOfSale: number | undefined;
  readonly today: string;
  readonly voucherKind: VoucherKindDefinition;
}): NewPending {
  const { config, error, lote, today, voucherKind } = options;
  const input = withFixedDates(options.input, voucherKind, today);
  const puntoVenta = input.pointOfSale ?? options.pointOfSale;

  if (!puntoVenta) {
    throw new InputValidationError(MISSING_POINT_OF_SALE_MESSAGE);
  }

  return {
    ...pendingData(input, config, puntoVenta),
    error: pendingErrorOf(error),
    fecha: isoDate(parseBillingDateInput(expected(input.billingDate, 'la fecha del pendiente'), today)),
    lote,
    moneda: resolveBillingCurrencyCode(input.currencyCode),
    origen: 'cola',
    receptor: input.documentNumber ? String(input.documentNumber) : undefined,
    tipo: voucherKind.arcaType,
    totalCentavos: toCents(input.totalAmount),
  };
}
