import { defined } from '../../lib/objects/defined';
import type { NewPending } from '../pending/pending-store';
import { isoDate } from '../vouchers/voucher-record.values';

import type { ExportJsonInput } from './export.json-input';
import {
  type ExportVoucherInput,
  type ExportVoucherPayload,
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
  { Actividades, Dst_cmp, Punto_vta }: Pick<ExportVoucherPayload, 'Actividades' | 'Dst_cmp' | 'Punto_vta'>,
): ExportJsonInput {
  const input = withoutOtherCountryData(given, Dst_cmp);
  const { associatedVoucher, saveClient } = input;

  return defined<EveryKey>({
    // La que se manda: sin escribirla, sale de la config, que puede cambiar.
    actividad: input.activity ?? Actividades?.Actividad[0]?.Id,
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
    puntoVenta: Punto_vta,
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
    entrada: exportJsonInputFrom(input, payload),
    origen: 'emision',
    puntoVenta: payload.Punto_vta,
    receptor: payload.Cliente,
    servicio: 'wsfex',
    solicitud: payload,
    tipo: payload.Cbte_Tipo,
  };
}
