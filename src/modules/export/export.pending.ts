import { formatArcaDateAsArgentineDate, parseArgentineDateInputAsArcaDate } from '../../lib/dates/arca-date';
import { isArcaDown } from '../../lib/errors/connection-error';
import { defined } from '../../lib/objects/defined';
import { resolveBillingCurrencyCode } from '../billing/currency-codes';
import type { ArcliConfig } from '../config/config.schemas';
import type { NewPending } from '../pending/pending-store';
import { pendingErrorOf, type UnsentVoucher } from '../pending/unsent';
import { isoDate, optionalCents } from '../vouchers/voucher-record.values';

import { resolveExportVoucherDate } from './export.dates';
import { completeExportAmount } from './export.items';
import type { ExportJsonInput } from './export.json-input';
import { EXPORT_VOUCHER_KIND, isExportNote } from './export.kinds';
import { exportNoteHasAssociated } from './export.notes';
import { resolveExportPointOfSale } from './export.numbering';
import {
  DEFAULT_EXPORT_CURRENCY_CODE,
  type ExportIssuedVoucher,
  type ExportVoucherInput,
  type ResolvedExportVoucher,
  withoutOtherCountryData,
} from './export.types';

/** Todas las claves de `--cargar`: una nueva no compila hasta decidir qué se guarda de ella. */
type EveryKey = { readonly [K in keyof Required<ExportJsonInput>]: ExportJsonInput[K] };

/**
 * La entrada de una E con las claves de `--cargar`, como `billingJsonInputFrom`: leerla de nuevo da la misma solicitud. Es
 * el único lugar que hace esta conversión. No lleva `cliente` (van los datos que completó), las claves deprecadas
 * (`monto`, `domicilioCliente`), `emitir` ni `previsualizar`.
 *
 * `numero` e `idSolicitud` van solo si se escribieron. Quien la vuelva a usar con otro número los tiene que sacar.
 */
function exportJsonInputFrom(
  given: ExportVoucherInput,
  /** Lo que se resolvió: con la solicitud armada, lo suyo. */
  resolved: { readonly activity?: number; readonly destinationCountry?: number; readonly pointOfSale: number },
): ExportJsonInput {
  // Sin saber qué país es el destino (ARCA no contestó), tampoco van: serían de otro.
  const input = withoutOtherCountryData(given, resolved.destinationCountry ?? NaN);
  const { associatedVoucher, saveClient } = input;

  return defined<EveryKey>({
    // La que se manda: sin escribirla, sale de la config, que puede cambiar.
    actividad: input.activity ?? resolved.activity,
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
    items: input.items?.map((item) =>
      defined({
        cantidad: item.quantity,
        codigo: item.code,
        descripcion: item.description,
        precioUnitario: item.unitPrice,
        unidad: item.unit,
      }),
    ),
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

/** El pendiente de una E o una de sus notas que se está por mandar. */
export function pendingFromExport(input: ExportVoucherInput, resolved: ResolvedExportVoucher): NewPending {
  const { display, payload, voucherKind } = resolved;

  return {
    atajo: voucherKind.shortcut,
    // El nombre y el domicilio del receptor ya van en la solicitud.
    contexto: defined({
      asociadoFecha: isoDate(display.associatedVoucher?.date),
      clienteId: input.savedClient?.id,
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

/**
 * El pendiente de una E si su vista previa falló porque ARCA no contesta, como `unsentAfterBillingPreview`: con otro
 * error, o si a la entrada le falta algo que no depende de ARCA, ninguno. Solo de la vista previa: después, a la E solo le queda la llamada que
 * emite. `associated`, el asociado de una nota, si ya se había leído.
 */
export function unsentAfterExportPreview(options: {
  readonly associated?: ExportIssuedVoucher;
  readonly config: ArcliConfig;
  readonly error: unknown;
  readonly input: ExportVoucherInput;
  readonly now: Date;
}): UnsentVoucher[] {
  const { associated, config, error, now } = options;

  if (!isArcaDown(error)) {
    return [];
  }

  try {
    const { amount, ...given } = completeExportAmount(options.input);
    const voucherKind = given.voucherKind ?? EXPORT_VOUCHER_KIND;
    const voucherDate = resolveExportVoucherDate(given.voucherDate, now);
    const adjusts = isExportNote(voucherKind) && exportNoteHasAssociated(given, voucherKind);
    const fix = (value: string | undefined) =>
      value?.trim() ? formatArcaDateAsArgentineDate(parseArgentineDateInputAsArcaDate(value, now)) : undefined;
    const input: ExportVoucherInput = {
      ...given,
      amount: options.input.amount,
      associatedVoucher: given.associatedVoucher && {
        ...given.associatedVoucher,
        date: fix(given.associatedVoucher.date),
      },
      paymentDate: fix(given.paymentDate),
      voucherDate: formatArcaDateAsArgentineDate(voucherDate),
    };
    // Sin moneda, la nota lleva la de su asociado: si no se pudo leer, no se sabe.
    const currency =
      given.currencyCode ?? associated?.currencyCode ?? (adjusts ? undefined : DEFAULT_EXPORT_CURRENCY_CODE);
    const pointOfSale = resolveExportPointOfSale(given.pointOfSale, config);

    return [
      {
        index: 1,
        pending: {
          atajo: voucherKind.shortcut,
          contexto: defined({ clienteId: given.savedClient?.id }),
          entrada: exportJsonInputFrom(input, {
            activity: associated?.activities[0] ?? config.exportacion?.actividad,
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
        },
      },
    ];
  } catch {
    return [];
  }
}
