import {
  arcaDateToInstant,
  arcaDateToIsoDate,
  formatArcaDateAsArgentineDate,
  formatDateAsArcaDate,
  isoDateToArcaDate,
  maxArcaDate,
  parseArgentineDateInputAsArcaDate,
} from '../../lib/dates/arca-date';
import { defined } from '../../lib/objects/defined';
import { expected } from '../../lib/objects/expected';
import { isForeignCurrency, type OfficialRate } from '../billing/billing.currency';
import { resolveBillingDateRange } from '../billing/billing.date-range';
import { minimumPaymentDueDate, parseBillingDateInput } from '../billing/billing.dates';
import { billingDefaultsFromConfig } from '../billing/billing.defaults';
import { emitBilling } from '../billing/billing.emission';
import { resolveBillingInput } from '../billing/billing.input';
import { parseBillingJsonInput } from '../billing/billing.json-input';
import { previewBilling } from '../billing/billing.preview';
import { earliestBillingDate, latestBillingDate } from '../billing/billing.rules';
import type { BillingCommandInput } from '../billing/billing.schemas';
import { BillingService, withoutNumber } from '../billing/billing.service';
import type { VoucherRequest } from '../billing/voucher-request';
import { getExportVoucherKindByArcaType, isExportNote } from '../catalog/export-kinds';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { getVoucherKindByArcaType } from '../catalog/voucher-kind-map';
import type { EmissionOutcome } from '../emission/emission-outcome';
import type { RetriedPending } from '../emission/emit-batch';
import { resolveExportType } from '../export/export.catalogs';
import {
  earliestExportVoucherDate,
  exportTypeTakesPaymentDate,
  latestExportVoucherDate,
  resolveExportVoucherDate,
} from '../export/export.dates';
import { emitExport, previewExport } from '../export/export.emission';
import { resolveExportInput } from '../export/export.input';
import { readExportJsonInput } from '../export/export.json-input';
import { withSavedItems } from '../export/export.pending';
import { ExportService, resolveExportNumbers } from '../export/export.service';
import type { ExportIssuedVoucher, ExportVoucherInput, ExportVoucherPayload } from '../export/export.types';
import type { IssuedVoucher } from '../vouchers/voucher-history';
import { toCents } from '../vouchers/voucher-record.values';

import type { SaleRequest } from './pending-request';
import type { RetriedVoucher, RetryOptions } from './pending-retry.types';
import type { StoredPending } from './pending-store';
import { alreadyIssuedNotice } from './pending-verification';
import { assertAsScheduled } from './scheduled';
import { takesOfficialRate, unusedRateOf } from './scheduled-rate';

/*
 * Lo que un reintento necesita de cada familia: rearmar la venta desde su `entrada`, saber qué fechas acepta ARCA y
 * mandarla por el camino de siempre (`emitBilling` y `emitExport`). Las fechas van en formato ARCA (yyyymmdd).
 */

/** Las fechas que acepta ARCA. */
export interface ArcaDateRange {
  readonly from: string;
  readonly to: string;
}

/** Lo que dejó mandarla, igual en las dos familias. */
export type RetriedOutcome = { readonly error: unknown } | { readonly voucher: RetriedVoucher };

/** Uno armado y validado, listo para mandar. */
export interface PreparedSale {
  /** La cotización que lleva la solicitud; en pesos, nada. */
  readonly cotizacion?: number;
  /** Lo que una nota E sin enviar toma de su asociado y no se sabía al dejarla pendiente, para mostrarlo. */
  readonly delAsociado?: Pick<StoredPending, 'moneda' | 'receptor' | 'totalCentavos'>;
  /** Lo que se va a mandar, para ver si ya se emitió otra igual. */
  readonly request: SaleRequest;
  /** Nunca tira: el error vuelve como dato, como en `emitBilling` y `emitExport`. */
  readonly send: (retried: RetriedPending) => Promise<RetriedOutcome>;
  /** El vencimiento de pago, si hubo que correrlo. */
  readonly vencimiento?: string;
}

export interface RetriedSale {
  /** La ventana de ARCA, sin mirar el último autorizado. */
  readonly dateWindow: (today: string) => ArcaDateRange;
  /** La del último autorizado de su tipo y punto de venta; nada, si no hay ninguno. */
  readonly lastDate: () => Promise<string | undefined>;
  /** El resultado de uno que ya estaba emitido. */
  readonly issued: (found: {
    readonly cae: string;
    readonly unidentifiedReceiver: boolean;
    readonly voucher: ExportIssuedVoucher | IssuedVoucher;
  }) => Promise<RetriedVoucher>;
  /**
   * Con su fecha, uno que tiene número va con la solicitud guardada tal cual (`needsNewRate` es la excepción). Con otra, o sin número, se rearma desde la
   * entrada y se valida como uno nuevo; el que tiene número lo conserva.
   */
  readonly prepare: (fecha: string) => Promise<PreparedSale>;
}

type SaleOptions = Omit<RetryOptions, 'chooseDate' | 'confirm'>;

/** Lee la entrada guardada: `InputValidationError` si ya no se puede. Uno programado sale solo como se aprobó. */
export function saleFrom(stored: StoredPending, options: SaleOptions): RetriedSale {
  const pending = withoutUnusedRate(stored);
  const sale = pending.servicio === 'wsfe' ? billingSale(pending, options) : exportSale(pending, options);
  const scheduled = pending.contexto?.programada;

  return scheduled
    ? {
        ...sale,
        async prepare(fecha) {
          const prepared = await sale.prepare(fecha);

          // Corrido ahora, o en un envío anterior: esa solicitud ya se controló.
          assertAsScheduled(prepared.request, stored, scheduled, prepared.vencimiento ?? dueDateOf(pending));

          return prepared;
        },
      }
    : sale;
}

/** Uno programado, sin la cotización escrita que ARCA no acepta: va la de ese día. */
const withoutUnusedRate = (pending: StoredPending): StoredPending =>
  pending.contexto?.programada && unusedRateOf(pending) !== undefined
    ? { ...pending, entrada: defined({ ...pending.entrada, cotizacionMoneda: undefined }) }
    : pending;

const dueDateOf = ({ solicitud }: StoredPending): string | undefined =>
  solicitud && ('CbteTipo' in solicitud ? solicitud.FchVtoPago : solicitud.Fecha_pago);

/** Desde qué día se lee su entrada: el que se cargó o, programado, el que sale, que es con el que se mostró. */
const loadedAtOf = ({ contexto, creadoEl }: StoredPending): Date =>
  contexto?.programada ? arcaDateToInstant(isoDateToArcaDate(contexto.programada.para)) : new Date(creadoEl);

const isRepeating = ({ contexto }: StoredPending) => contexto?.programada?.serie !== undefined;

/** Uno programado sin cotización escrita: sale con la oficial de ese momento. */
const officialRateOf = (pending: StoredPending): OfficialRate | undefined =>
  pending.contexto?.programada && takesOfficialRate(pending) ? { repeats: isRepeating(pending) } : undefined;

const foreignRate = (currency: string, rate: number) => (currency === 'PES' ? undefined : rate);

/**
 * ARCA lo rechazó y la cotización era la oficial: pudo ser por ella (2053 y 1604, WSFEX; 10038, WSFEv1), y la guardada se
 * rechazaría en cada intento. Va la misma solicitud con la de ahora. Uno sin confirmar no: puede haber salido con la suya.
 */
const needsNewRate = ({ entrada, estado, moneda, motivo }: StoredPending): boolean =>
  estado === 'a-revisar' &&
  motivo === 'rechazado' &&
  entrada?.cotizacionMoneda === undefined &&
  isForeignCurrency({ currencyCode: moneda });

/** Con la fecha en que se mandó. */
const keepsDate = ({ fecha: stored }: StoredPending, fecha: string) => stored === arcaDateToIsoDate(fecha);

/** El cliente guardado con que se cargó. */
export const clientLink = ({ contexto }: StoredPending): { readonly id: string } | undefined =>
  contexto?.clienteId === undefined ? undefined : { id: contexto.clienteId };

function outcomeOf<R>(outcome: EmissionOutcome<R>, toVoucher: (result: R) => RetriedVoucher): RetriedOutcome {
  if ('error' in outcome) {
    return { error: outcome.error };
  }

  const [result] = outcome.results;

  // Sin error, `emitBatch` devuelve un resultado por item. Como `send` nunca tira, que falte también vuelve como error.
  return result === undefined
    ? { error: new Error('Error interno de ARCLI: falta el resultado de la emisión.') }
    : { voucher: toVoucher(result) };
}

/**
 * La entrada con `fecha` y las demás fechas enteras, como se resolvieron al cargarla (`day`): una sin escribir sale de la
 * del comprobante, y a "10" le falta el mes. Así el período de servicio no se mueve. El vencimiento de pago, solo si
 * queda antes del mínimo.
 */
function redateBilling(
  input: BillingCommandInput,
  kind: VoucherKindDefinition,
  { day, fecha, today }: { readonly day: string; readonly fecha: string; readonly today: string },
): { readonly input: BillingCommandInput; readonly vencimiento?: string } {
  const { associatedPeriod, associatedVoucher } = input;
  const original = resolveBillingDateRange(input, kind, day);
  const label = (date: string | undefined) => date && formatArcaDateAsArgentineDate(date);
  const full = (value: string | undefined) => (value ? label(parseBillingDateInput(value, day)) : value);
  const paymentDueDate =
    original.paymentDueDate && maxArcaDate(original.paymentDueDate, minimumPaymentDueDate(fecha, today, kind));

  return {
    input: {
      ...input,
      associatedPeriod: associatedPeriod && {
        ...associatedPeriod,
        desde: full(associatedPeriod.desde),
        hasta: full(associatedPeriod.hasta),
      },
      associatedVoucher: associatedVoucher && { ...associatedVoucher, fecha: full(associatedVoucher.fecha) },
      billingDate: label(fecha),
      dueDay: undefined,
      paymentDueDate: label(paymentDueDate),
      serviceEndDate: label(original.serviceEndDate),
      serviceStartDate: label(original.serviceStartDate),
    },
    vencimiento: paymentDueDate === original.paymentDueDate ? undefined : paymentDueDate,
  };
}

function billingSale(pending: StoredPending, options: SaleOptions): RetriedSale {
  const { clock, gateways, runtime } = options;
  const loadedAt = loadedAtOf(pending);
  const repeats = isRepeating(pending);
  const kind = expected(getVoucherKindByArcaType(pending.tipo), 'el tipo de comprobante del pendiente');
  const resolved = resolveBillingInput({
    defaults: billingDefaultsFromConfig(runtime.config, { repeats }),
    file: parseBillingJsonInput(defined({ ...pending.entrada, guardarCliente: undefined })),
    flags: { emitir: true },
    now: loadedAt,
    shortcut: kind.shortcut,
  });
  const request = pending.solicitud as undefined | VoucherRequest;
  const [associated] = request?.CbtesAsoc ?? [];
  const { associatedVoucher } = resolved.input;
  // Con el código con que se intentó, y sobre el que iba, aunque `emisor.facturaA` haya cambiado.
  const input: BillingCommandInput = {
    ...resolved.input,
    ...(associated && associatedVoucher && { associatedVoucher: { ...associatedVoucher, tipo: associated.Tipo } }),
    savedClient: clientLink(pending),
    voucherType: pending.tipo,
  };

  /** La oficial con que iría hoy esa solicitud. */
  async function rateOfToday({ CanMisMonExt, MonCotiz, MonId }: VoucherRequest, fecha: string): Promise<number> {
    const official: Pick<BillingCommandInput, 'billingDate' | 'currencyCode' | 'exchangeRate' | 'sameCurrency'> = {
      billingDate: formatArcaDateAsArgentineDate(fecha),
      currencyCode: MonId,
      sameCurrency: CanMisMonExt === 'S',
    };
    const { exchangeRate } = await new BillingService({ clock }).resolveExchangeRate(official, gateways.billing);

    return exchangeRate ?? MonCotiz;
  }

  async function arm(fecha: string) {
    const today = formatDateAsArcaDate(clock.now());

    if (request && keepsDate(pending, fecha)) {
      const { FchVtoPago: dueDate } = request;
      // En la factura FCE no puede ser anterior a hoy (10164): sin correrlo, ARCA la rechazaría en cada intento.
      const vencimiento = dueDate && maxArcaDate(dueDate, minimumPaymentDueDate(fecha, today, kind));
      const isMoved = vencimiento !== dueDate;
      const MonCotiz = needsNewRate(pending) ? await rateOfToday(request, fecha) : request.MonCotiz;
      const payload = { ...withoutNumber(request), MonCotiz, ...(isMoved && { FchVtoPago: vencimiento }) };

      return {
        item: { input, preview: { payload }, warnings: [] },
        vencimiento: isMoved ? vencimiento : undefined,
      };
    }

    const { input: redated, vencimiento } = redateBilling(input, kind, {
      day: formatDateAsArcaDate(loadedAt),
      fecha,
      today,
    });
    const [item] = await previewBilling({
      clock,
      gateways,
      officialRate: officialRateOf(pending),
      plan: { inputIndexes: [1], inputs: [redated], invalidItems: [], isBatch: false, total: 1 },
      runtime,
    });

    return { item: expected(item, 'la vista previa del pendiente'), vencimiento };
  }

  return {
    dateWindow: (today) => ({
      from: earliestBillingDate(input.concept, kind, today),
      to: latestBillingDate(input.concept, kind, today),
    }),
    async issued({ cae, unidentifiedReceiver, voucher }) {
      const result = new BillingService({ clock }).confirmedResult(
        { input, runtime },
        {
          cae,
          notice: alreadyIssuedNotice(unidentifiedReceiver),
          request: expected(request, 'la solicitud del pendiente'),
          voucher: voucher as IssuedVoucher,
        },
      );

      return { input, result, servicio: 'wsfe' };
    },
    async lastDate() {
      const last = await gateways.history.getLastNumber(pending.puntoVenta, pending.tipo);

      return last > 0 ? (await gateways.history.getVoucher(last, pending.puntoVenta, pending.tipo))?.date : undefined;
    },
    async prepare(fecha) {
      const { item, vencimiento } = await arm(fecha);
      const { MonCotiz, MonId } = item.preview.payload;

      return {
        cotizacion: foreignRate(MonId, MonCotiz),
        request: item.preview.payload,
        send: async (retried) =>
          outcomeOf(
            await emitBilling({
              ...options,
              gateway: gateways.billing,
              history: gateways.history,
              items: [{ ...item, index: 1, kind: 'emission', voucherNumber: request?.CbteDesde }],
              loteId: pending.lote?.id,
              pending: options.store,
              retried,
              scope: { isBatch: false, total: 1 },
            }),
            (result) => ({ input: item.input, result, servicio: 'wsfe' }),
          ),
        vencimiento,
      };
    },
  };
}

/** Como `redateBilling`: en la E, la única otra fecha es la de pago (1674: no puede ser anterior a la del comprobante). */
function redateExport(
  input: ExportVoucherInput,
  loadedAt: Date,
  fecha: string,
): { readonly input: ExportVoucherInput; readonly vencimiento?: string } {
  const written = input.paymentDate?.trim();
  const original = written
    ? parseArgentineDateInputAsArcaDate(written, loadedAt)
    : resolveExportVoucherDate(input.voucherDate, loadedAt);
  const paymentDate = maxArcaDate(original, fecha);
  const takesPaymentDate = exportTypeTakesPaymentDate(
    resolveExportType(input.exportType),
    input.voucherKind !== undefined && isExportNote(input.voucherKind),
  );

  return {
    input: {
      ...input,
      // Sin escribirla no se agrega: va la del comprobante, y donde no corresponde es un aviso.
      paymentDate: written ? formatArcaDateAsArgentineDate(paymentDate) : undefined,
      voucherDate: formatArcaDateAsArgentineDate(fecha),
    },
    vencimiento: takesPaymentDate && paymentDate !== original ? paymentDate : undefined,
  };
}

function exportSale(pending: StoredPending, options: SaleOptions): RetriedSale {
  const { clock, gateways, records, runtime } = options;
  const gateway = gateways.exportation;
  const loadedAt = loadedAtOf(pending);
  const officialRate = officialRateOf(pending);
  const voucherKind = expected(getExportVoucherKindByArcaType(pending.tipo), 'el tipo de comprobante del pendiente');
  const request = pending.solicitud as ExportVoucherPayload | undefined;
  const resolved = resolveExportInput({
    emitterCuit: runtime.cuit,
    // El número y el `Id` escritos al cargarla no sirven para otro envío.
    file: readExportJsonInput(
      defined({ ...pending.entrada, guardarCliente: undefined, idSolicitud: undefined, numero: undefined }),
    ),
    flags: { emitir: true },
    now: loadedAt,
    voucherKind,
  });
  const input: ExportVoucherInput = {
    ...resolved.input,
    items: withSavedItems(resolved.input.items, pending.contexto?.itemsGuardados),
    requestId: request?.Id,
    savedClient: clientLink(pending),
    voucherNumber: request?.Cbte_nro,
  };

  /** La guardada, con los nombres de las tablas de ARCA, que no se guardan. Se arma con el día en que se cargó. */
  async function asSent(sent: ExportVoucherPayload) {
    const preview = await previewExport({
      clock: { now: () => loadedAt },
      gateway,
      input,
      officialRate,
      records,
      runtime,
    });

    return { input, ...preview, resolved: { ...preview.resolved, payload: sent } };
  }

  async function arm(fecha: string) {
    const sent = request && keepsDate(pending, fecha) ? request : undefined;

    if (sent && !needsNewRate(pending)) {
      return { ready: await asSent(sent) };
    }

    const { input: redated, vencimiento } = redateExport(input, loadedAt, fecha);
    const preview = await previewExport({ clock, gateway, input: redated, officialRate, records, runtime });

    if (sent) {
      const payload = { ...sent, Moneda_ctz: preview.resolved.payload.Moneda_ctz };

      return { ready: { input, ...preview, resolved: { ...preview.resolved, payload } } };
    }

    return { ready: { input: redated, ...preview }, vencimiento };
  }

  return {
    dateWindow: (today) => ({
      from: earliestExportVoucherDate(today),
      to: latestExportVoucherDate(resolveExportType(input.exportType), today),
    }),
    async issued({ cae, unidentifiedReceiver, voucher }) {
      const { resolved: sent } = await asSent(expected(request, 'la solicitud del pendiente'));
      const result = new ExportService({ clock }).confirmedResult(
        { resolved: sent, runtime },
        { cae, notice: alreadyIssuedNotice(unidentifiedReceiver), voucher: voucher as ExportIssuedVoucher },
      );

      return { input, result: { ...result, savedClient: input.savedClient }, servicio: 'wsfex' };
    },
    async lastDate() {
      const { puntoVenta: pointOfSale, tipo: arcaType } = pending;
      const number = await gateway.getLastVoucherNumber(arcaType, pointOfSale);

      return number > 0 ? (await gateway.getVoucher({ arcaType, number, pointOfSale }))?.date : undefined;
    },
    async prepare(fecha) {
      const { ready, vencimiento } = await arm(fecha);
      const { Cliente, Imp_total, Moneda_ctz, Moneda_Id } = ready.resolved.payload;

      return {
        cotizacion: foreignRate(Moneda_Id, Moneda_ctz),
        delAsociado: { moneda: Moneda_Id, receptor: Cliente, totalCentavos: toCents(Imp_total) },
        request: ready.resolved.payload,
        async send(retried) {
          let { payload } = ready.resolved;

          // Los de la vista previa pudieron quedar tomados: por los que se mandaron antes, o mientras se confirmaba. El
          // `Id` guardado también: es de todo el emisor, y si lo usó otra E, ARCA contestaría con esa.
          try {
            const { requestId, voucherNumber } = await resolveExportNumbers(
              { input: { voucherNumber: request?.Cbte_nro }, pointOfSale: pending.puntoVenta, voucherKind },
              gateway,
            );

            payload = { ...payload, Cbte_nro: voucherNumber, Id: Math.max(requestId, request?.Id ?? 0) };
          } catch (error) {
            return { error };
          }

          return outcomeOf(
            await emitExport({
              ...options,
              ...ready,
              gateway,
              history: gateway,
              pending: options.store,
              resolved: { ...ready.resolved, payload },
              retried,
            }),
            (result) => ({ input: ready.input, result, servicio: 'wsfex' }),
          );
        },
        vencimiento,
      };
    },
  };
}
