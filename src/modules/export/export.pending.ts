import { formatArcaDateAsArgentineDate, parseArgentineDateInputAsArcaDate } from '../../lib/dates/arca-date';
import { isArcaDown } from '../../lib/errors/connection-error';
import { defined } from '../../lib/objects/defined';
import { resolveBillingCurrencyCode } from '../catalog/currency-codes';
import { EXPORT_VOUCHER_KIND, isExportNote } from '../catalog/export-kinds';
import { DEFAULT_EXPORT_CURRENCY_CODE } from '../catalog/export-values';
import type { ArcliConfig } from '../config/config.schemas';
import { savedPriceNotLeft } from '../items/saved-items';
import type { QueuedPending, SentPending } from '../pending/pending-store';
import { assertSchedulable, scheduledFrom } from '../pending/scheduled';
import { pendingErrorOf, type UnsentVoucher } from '../pending/unsent';
import { itemsToJson } from '../vouchers/voucher-item.json-input';
import { isoDate, optionalCents } from '../vouchers/voucher-record.values';

import { resolveExportType } from './export.catalogs';
import { exportFixedExchangeRate, exportRateOfTheDay, isForeignExportCurrency } from './export.currency';
import { resolveExportVoucherDate } from './export.dates';
import { completeExportAmount } from './export.items';
import type { ExportJsonInput } from './export.json-input';
import { exportNoteHasAssociated } from './export.notes';
import { resolveExportPointOfSale } from './export.numbering';
import {
  type ExportReadSoFar,
  type ExportVoucherInput,
  type ResolvedExportVoucher,
  withoutOtherCountryData,
} from './export.types';

/** Todas las claves de `--cargar`: una nueva no compila hasta decidir qué se guarda de ella. */
type EveryKey = { readonly [K in keyof Required<ExportJsonInput>]: ExportJsonInput[K] };

/**
 * La entrada de una E con las claves de `--cargar`, como `billingJsonInputFrom`: leerla de nuevo da la misma solicitud. Es
 * el único lugar que hace esta conversión. No lleva `cliente` (van los datos que completó), las claves deprecadas
 * (`monto`, `domicilioCliente`), `email` ni `asunto` (al reintentarla no se manda), `emitir` ni `previsualizar`.
 *
 * `numero` e `idSolicitud` van solo si se escribieron. Quien la vuelva a usar con otro número los tiene que sacar.
 */
function exportJsonInputFrom(
  given: ExportVoucherInput,
  /** Lo que se resolvió: con la solicitud armada, lo suyo. */
  resolved: { readonly activity?: number; readonly destinationCountry?: number; readonly pointOfSale: number },
): ExportJsonInput {
  // Sin datos de un cliente guardado que dependan del país, no hace falta saber cuál es (`unsentAfterExportPreview`).
  const input = withoutOtherCountryData(given, resolved.destinationCountry ?? NaN);
  const { associatedVoucher, saveClient } = input;

  return defined<EveryKey>({
    // La que se manda: sin escribirla, sale del asociado o de la config, que puede cambiar.
    actividad: input.activity ?? resolved.activity,
    asunto: undefined,
    cliente: undefined,
    codigoMoneda: input.currencyCode,
    comprobanteAsociado:
      associatedVoucher &&
      defined({
        atajo: associatedVoucher.shortcut,
        cuit: associatedVoucher.cuit,
        fecha: associatedVoucher.date,
        numero: associatedVoucher.number,
        puntoVenta: associatedVoucher.pointOfSale,
        tipo: associatedVoucher.arcaType,
      }),
    cotizacionMoneda: input.exchangeRate,
    cuitPais: input.clientCountryCuit,
    descripcion: input.description,
    descripcionIncoterm: input.incotermDescription,
    domicilioCliente: undefined,
    email: undefined,
    emitir: undefined,
    // Escrita pero vacía es la de hoy, con un aviso que ya salió.
    fechaComprobante: input.voucherDate?.trim() || undefined,
    fechaPago: input.paymentDate,
    formaPago: input.paymentTerms,
    guardarCliente: saveClient && (saveClient.alias ?? true),
    idImpositivo: input.clientTaxId,
    idSolicitud: input.requestId,
    idioma: input.language,
    incoterm: input.incoterm,
    items: input.items && itemsToJson(input.items),
    mismaMoneda: input.sameCurrency,
    monto: undefined,
    montoTotal: input.amount,
    numero: input.voucherNumber,
    observaciones: input.observations,
    observacionesComerciales: input.commercialObservations,
    paisDestino: input.destinationCountry,
    pdf: input.pdf,
    permisoExistente: input.permitsExisting,
    permisos: input.permits?.slice(),
    previsualizar: undefined,
    puntoVenta: resolved.pointOfSale,
    receptorDomicilio: input.clientAddress,
    receptorNombre: input.clientName,
    tipoExpo: input.exportType,
  });
}

/** Qué ítems salieron de uno guardado, por su lugar: sin eso, al reintentarla su unidad sería un error si ARCA no la tiene. */
const savedItemsOf = ({ items }: Pick<ExportVoucherInput, 'items'>) =>
  items?.some(({ savedItem }) => savedItem) ? items.map(({ savedItem }) => savedItem?.id ?? null) : undefined;

/** Los ítems de `entrada`, con los que salieron de uno guardado marcados otra vez (`contexto.itemsGuardados`). */
export const withSavedItems = (
  items: ExportVoucherInput['items'],
  saved: ReadonlyArray<string | null> = [],
): ExportVoucherInput['items'] =>
  items?.map((item, position) => {
    const id = saved[position];

    return id ? { ...item, savedItem: { id } } : item;
  });

/** El pendiente de una E o una de sus notas que se está por mandar. */
export function pendingFromExport(input: ExportVoucherInput, resolved: ResolvedExportVoucher): SentPending {
  const { display, payload, voucherKind } = resolved;

  return {
    atajo: voucherKind.shortcut,
    // El nombre y el domicilio del receptor ya van en la solicitud.
    contexto: defined({
      asociadoFecha: isoDate(display.associatedVoucher?.date),
      clienteId: input.savedClient?.id,
      itemsGuardados: savedItemsOf(input),
      paisNombre: display.countryName,
    }),
    entrada: exportJsonInputFrom(input, {
      activity: payload.Actividades?.Actividad[0]?.Id,
      destinationCountry: payload.Dst_cmp,
      pointOfSale: payload.Punto_vta,
    }),
    origen: 'emision',
    puntoVenta: payload.Punto_vta,
    receptor: payload.Cliente,
    servicio: 'wsfex',
    solicitud: payload,
    tipo: payload.Cbte_Tipo,
  };
}

/** Lo que se puede dejar pendiente de una E que falló en la vista previa. */
export interface UnsentExport {
  /** Por qué no se puede, aunque ARCA no contestó, y qué hacer para que sí. */
  readonly notLeft?: string;
  readonly unsent: readonly UnsentVoucher[];
}

/** La entrada con las fechas completas, como se leen en `now`: la del comprobante siempre; las demás, si se escribieron. */
function withFixedDates(input: ExportVoucherInput, now: Date): ExportVoucherInput {
  const { associatedVoucher } = input;
  const fix = (value: string | undefined) =>
    value?.trim() ? formatArcaDateAsArgentineDate(parseArgentineDateInputAsArcaDate(value, now)) : undefined;

  return {
    ...input,
    associatedVoucher: associatedVoucher && { ...associatedVoucher, date: fix(associatedVoucher.date) },
    paymentDate: fix(input.paymentDate),
    voucherDate: formatArcaDateAsArgentineDate(resolveExportVoucherDate(input.voucherDate, now)),
  };
}

/**
 * Como `assertSchedulableBilling`. Sin moneda va en dólares, o en la de su asociado, que todavía no se leyó. Tampoco se leyó el
 * tipo de una nota sin escribirlo: se controla otra vez al armarla (`scheduledFromExport`).
 */
export function assertSchedulableExport(input: ExportVoucherInput, repeats: boolean, namesOptions = true): void {
  const isForeign = isForeignExportCurrency(input.currencyCode);
  const voucher = {
    currencyCode: input.currencyCode ?? DEFAULT_EXPORT_CURRENCY_CODE,
    exportType: resolveExportType(input.exportType),
    sameCurrency: input.sameCurrency,
  };

  assertSchedulable({
    arcaRate: exportRateOfTheDay({ ...voucher, isNote: isExportNote(input.voucherKind ?? EXPORT_VOUCHER_KIND) }),
    missingRate: isForeign && input.exchangeRate === undefined && exportFixedExchangeRate(voucher) === undefined,
    namesOptions,
    date: input.voucherDate,
    email: input.email,
    number: input.voucherNumber ?? input.requestId,
    pdf: input.pdf,
    repeats,
    saveClient: input.saveClient,
    writtenRate: input.exchangeRate !== undefined && isForeign,
  });
}

/** El programado, desde lo que se resolvió para el día en que sale (`now`). Con `repeats`, todos los meses. */
export function scheduledFromExport(
  input: ExportVoucherInput,
  resolved: ResolvedExportVoucher,
  { namesOptions, now, repeats }: { readonly namesOptions?: boolean; readonly now: Date; readonly repeats: boolean },
): QueuedPending {
  const { Moneda_Id: currencyCode, Tipo_expo: exportType } = resolved.payload;

  // De una nota, con el tipo y la moneda que tomó de su asociado.
  assertSchedulableExport({ ...input, currencyCode, exportType: resolveExportType(exportType) }, repeats, namesOptions);

  const sent = pendingFromExport(withFixedDates(input, now), resolved);

  return scheduledFrom(sent, { email: input, items: input.items, repeats });
}

const NOTHING_UNSENT: UnsentExport = { unsent: [] };

/**
 * El pendiente de una E si su vista previa falló porque ARCA no contesta, como `unsentAfterBillingPreview`: con otro
 * error, o si a la entrada le falta algo que no depende de ARCA, ninguno. Solo de la vista previa: después, a la E solo
 * le queda la llamada que emite. `read`, lo que la vista previa llegó a leer (`onRead`).
 *
 * Con el país escrito por nombre y sin resolver no se sabe si el ID impositivo y el CUIT del país del cliente guardado
 * son de ese país: no se deja pendiente, para no guardarlo sin ellos. Tampoco una nota con un precio guardado si no se
 * leyó el asociado, que dice la moneda (`savedPriceNotLeft`).
 */
export function unsentAfterExportPreview(options: {
  readonly config: ArcliConfig;
  readonly error: unknown;
  readonly input: ExportVoucherInput;
  readonly now: Date;
  readonly read: ExportReadSoFar;
}): UnsentExport {
  const { config, error, now, read } = options;
  const { associated, destinationCountry } = read;

  if (!isArcaDown(error)) {
    return NOTHING_UNSENT;
  }

  try {
    const { amount, ...given } = completeExportAmount(options.input);
    const voucherKind = given.voucherKind ?? EXPORT_VOUCHER_KIND;
    const voucherDate = resolveExportVoucherDate(given.voucherDate, now);
    const adjusts = isExportNote(voucherKind) && exportNoteHasAssociated(given, voucherKind);
    const input: ExportVoucherInput = { ...withFixedDates(given, now), amount: options.input.amount };
    // Sin moneda, la nota lleva la de su asociado: si no se pudo leer, no se sabe.
    const currency =
      given.currencyCode ?? associated?.currencyCode ?? (adjusts ? undefined : DEFAULT_EXPORT_CURRENCY_CODE);
    const pointOfSale = resolveExportPointOfSale(given.pointOfSale, config);

    // Solo está con el país por nombre: por código ya se comparó al leer la entrada.
    if (given.savedClientCountry && destinationCountry === undefined) {
      return {
        notLeft: `No quedó pendiente: ARCA no llegó a confirmar qué país es "${given.destinationCountry}", y de eso depende si van el CUIT del país y el ID impositivo del cliente guardado. Para dejarlo pendiente, escribí el país de destino por código (el de ese cliente es ${given.savedClientCountry.code}).`,
        unsent: [],
      };
    }

    const notLeft = adjusts && !associated && !given.currencyCode?.trim() ? savedPriceNotLeft(given.items) : undefined;

    if (notLeft) {
      return { notLeft, unsent: [] };
    }

    const pending: UnsentVoucher['pending'] = {
      atajo: voucherKind.shortcut,
      contexto: defined({ clienteId: given.savedClient?.id, itemsGuardados: savedItemsOf(given) }),
      entrada: exportJsonInputFrom(input, {
        // La de la nota es la de su asociado: sin leerla no va, y se resuelve al emitirla.
        activity: adjusts ? associated?.activities[0] : config.exportacion?.actividad,
        destinationCountry,
        pointOfSale,
      }),
      error: pendingErrorOf(error),
      fecha: isoDate(voucherDate),
      moneda: currency && resolveBillingCurrencyCode(currency),
      origen: 'cola',
      puntoVenta: pointOfSale,
      receptor: given.clientName ?? associated?.clientName,
      servicio: 'wsfex',
      tipo: voucherKind.arcaType,
      totalCentavos: optionalCents(amount),
    };

    return { unsent: [{ index: 1, pending, ...(given.email ? { withEmail: true } : {}) }] };
  } catch {
    return NOTHING_UNSENT;
  }
}
