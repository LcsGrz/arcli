import { DEPRECATED_EXPORT_RESPONSE_KEYS } from '../../lib/json/deprecations';
import { describeMissingRawResponse } from '../billing/emission-response';
import { serializeSavedClientLink } from '../clients/saved-client';
import { serializeLocalSave } from '../local-data/local-save.presenter';
import { missingCharacterNotices } from '../pdf/missing-characters';
import { serializePdfOutcome } from '../pdf/pdf.serialize';

import { getExportVoucherKindByArcaType } from './export.kinds';
import type { ExportExecutionResult, ExportResponseError } from './export.types';

interface ExportSerializeOptions {
  readonly raw?: boolean;
}

export function formatRawResponse(result: ExportExecutionResult): unknown {
  return result.response.raw ?? describeMissingRawResponse(result);
}

/** Lo que WSFEX tiene y wsfe no: destino, incoterm, permisos, items reales y el asociado de las notas. */
function formatExportBlock(result: ExportExecutionResult): Record<string, unknown> {
  const { payload, display } = result;

  const associated = payload.Cmps_asoc?.Cmp_asoc[0];

  return {
    // Vacio si la E va sin actividad.
    actividad: payload.Actividades?.Actividad.map((activity) => activity.Id) ?? [],
    cliente: payload.Cliente,
    // Solo en las notas; en la factura, null.
    comprobanteAsociado: associated
      ? {
          atajo: getExportVoucherKindByArcaType(associated.Cbte_tipo)?.shortcut ?? null,
          fecha: display.associatedVoucher?.date ?? null,
          numero: associated.Cbte_nro,
          puntoVenta: associated.Cbte_punto_vta,
          tipoArca: associated.Cbte_tipo,
          total: display.associatedVoucher?.total ?? null,
        }
      : null,
    // Sin CUIT del pais la E va solo con el ID impositivo (error 1580).
    cuitPaisCliente: payload.Cuit_pais_cliente ?? null,
    destino: { codigo: payload.Dst_cmp, nombre: display.countryName ?? null },
    domicilioCliente: payload.Domicilio_cliente,
    formaPago: payload.Forma_pago,
    idImpositivo: payload.Id_impositivo || null,
    idioma: payload.Idioma_cbte,
    incoterm: payload.Incoterms || null,
    incotermDescripcion: payload.Incoterms_Ds || null,
    items: payload.Items.Item.map((item) => ({
      cantidad: item.Pro_qty,
      codigo: item.Pro_codigo || null,
      descripcion: item.Pro_ds,
      precioUnitario: item.Pro_precio_uni,
      total: item.Pro_total_item,
      unidad: display.unitNames[item.Pro_umed] ?? null,
      unidadCodigo: item.Pro_umed,
    })),
    mismaMoneda: payload.CanMisMonExt === 'S',
    permisos: payload.Permisos?.Permiso ?? [],
    // Aditivo: lo que contesto `FEXCheck_Permiso` de cada permiso; vacio si el comprobante no lleva permisos.
    verificacionPermisos: (display.permitChecks ?? []).map((check) => ({
      estado: check.status,
      permiso: check.permit,
    })),
    tipoExpo: payload.Tipo_expo,
  };
}

function withSpanishKeys(item: ExportResponseError): Record<string, unknown> {
  // Un texto suelto, sin codigo, no arrastra las claves deprecadas.
  return item.code === undefined
    ? { codigo: null, mensaje: item.message }
    : { ...item, codigo: item.code, mensaje: item.message };
}

export function serializeExportResult(
  result: ExportExecutionResult,
  options: ExportSerializeOptions = {},
): Record<string, unknown> {
  const { errors, events } = result.response;
  const deprecated = [
    ...(errors.length + events.length > 0 ? [DEPRECATED_EXPORT_RESPONSE_KEYS] : []),
    ...(result.deprecations ?? []),
  ];
  const summary: Record<string, unknown> = {
    atajo: result.voucherKind.shortcut,
    avisos: [...(result.warnings ?? []), ...missingCharacterNotices(result.pdf)],
    cae: result.response.cae,
    caeVencimiento: result.response.caeVencimiento,
    // CLIENTES-1 PR 3: solo si se facturó a un cliente guardado (aditivo).
    ...(result.savedClient ? { clienteGuardado: serializeSavedClientLink(result.savedClient) } : {}),
    comprobante: result.voucherKind.displayName,
    ...(deprecated.length > 0 ? { deprecado: deprecated } : {}),
    entorno: result.environment,
    errores: errors.map(withSpanishKeys),
    estado: result.response.status,
    eventos: events.map(withSpanishKeys),
    exportacion: formatExportBlock(result),
    // LIBRO-1: si quedó guardado en esta computadora; `null` sin nada que guardar (vista previa, rechazo sin CAE).
    guardadoLocal: serializeLocalSave(result.localRecord),
    numero: result.payload.Cbte_nro,
    observaciones: result.response.observaciones,
    observacion: result.response.observacion,
    ...serializePdfOutcome(result.pdf),
    previsualizacion: result.dryRun,
    puntoVenta: result.payload.Punto_vta,
    resultado: result.response.resultado,
    solicitud: result.payload,
    sugerencias: result.response.suggestions,
    tipoArca: result.voucherKind.arcaType,
  };

  return options.raw ? { ...summary, respuesta: formatRawResponse(result) } : summary;
}
