import Big from 'big.js';

import { arcaDateToIsoDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { defined } from '../../lib/objects/defined';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import {
  DEFAULT_EXPORT_TYPE,
  DEFAULT_EXPORT_UNIT_CODE,
  EXPORT_TYPE_VALUES,
  type ExportType,
} from '../catalog/export-values';
import type { ArcliConfig } from '../config/config.schemas';
import { printedNamesOf } from '../export/export.printed-names';
import type {
  ExportExecutionResult,
  ExportIssuedItem,
  ExportIssuedVoucher,
  ExportSavedDisplay,
} from '../export/export.types';

import type { IssuedVoucher } from './voucher-history';
import {
  arcaDate,
  emissionDocuments,
  fromCents,
  fromDecimalText,
  isoDate,
  optionalCents,
  optionalPesos,
  optionalSixDecimals,
  sameCurrency,
  text,
  toCents,
  toSixDecimals,
} from './voucher-record.values';
import { exportExtras, exportExtrasOf } from './voucher-record-export-extras';
import { issuerExtras } from './voucher-record-issuer';
import { billingRecordItems, itemExtras } from './voucher-record-items';
import type { RecordItem, VoucherRecord } from './voucher-record-store';

/*
 * LIBRO-1 (diseño 2.2): los mapeos puros entre lo que emite o trae ARCA y lo que se guarda en esta computadora, y de
 * vuelta, para que `consultar` muestre lo guardado con los presenters de siempre. Lo emitido entra con
 * `fuente = 'emitido'` y lo traído de ARCA con `fuente = 'arca'`, los dos con el detalle completo. Dinero en centavos
 * exactos (big.js) y cotización e ítems en texto con 6 decimales. `undefined` es "no guardar": sin CAE, vista previa o
 * CAEA (decisión 3).
 */

/** Un `--cargar` con varios: todos los comprobantes llevan el mismo `loteId`. */
export interface RecordFromEmissionOptions {
  readonly loteId?: string;
  /** El cliente guardado al que se facturó (`--cliente`): su id. */
  readonly clienteId?: string;
  /**
   * El emisor de la config al emitir, que va en el PDF y ARCA no tiene: queda en `extras` (voucher-record-issuer.ts)
   * para rehacer el PDF con lo de ese momento.
   */
  readonly emisor?: ArcliConfig['emisor'];
}

/**
 * Lo que solo tiene ARCLI de un A/B/C, de la entrada (lo pasa quien emite, LIBRO-1 PR 2): ARCA no lo recibe, y como lo
 * emitido queda con el detalle completo, después no se puede sumar.
 */
export interface RecordFromBillingEmissionOptions extends RecordFromEmissionOptions {
  /** La del PDF: la de la entrada o la de la config (`resolveSaleCondition`). */
  readonly condicionVenta?: string;
  readonly descripcion?: string;
  readonly receptorDomicilio?: string;
  /** Si no viene, el del padrón que muestra la emisión (`receiver.name`). */
  readonly receptorNombre?: string;
}

/**
 * Lo emitido en A, B o C (también FCE, recibos y notas): el detalle entero, con lo que mandó ARCLI y lo que contestó
 * ARCA. Sin CAE (vista previa, rechazo) no se guarda; el observado con CAE sí.
 */
export function recordFromBillingEmission(
  result: Pick<BillingExecutionResult, 'dryRun' | 'items' | 'payload' | 'receiver' | 'response' | 'voucherNumber'>,
  options: RecordFromBillingEmissionOptions = {},
): VoucherRecord | undefined {
  const { items, payload, response } = result;
  const numero = response.arcaNumber ?? result.voucherNumber;
  // La solicitud es lo que se envió: el número con que se mandó, aunque ARCA informe otro.
  const sentNumber = result.voucherNumber ?? numero;

  if (result.dryRun || !response.cae || numero === undefined) {
    return undefined;
  }

  const extras = { ...issuerExtras(options.emisor), ...itemExtras(items) };

  return defined<VoucherRecord>({
    alicuotasIva: (payload.Iva ?? []).map((iva) => ({
      alicuotaId: iva.Id,
      baseCentavos: toCents(iva.BaseImp),
      importeCentavos: toCents(iva.Importe),
    })),
    asociados: (payload.CbtesAsoc ?? []).map((associated) =>
      defined({
        cuit: text(associated.Cuit),
        fecha: isoDate(associated.CbteFch),
        numero: associated.Nro,
        puntoVenta: associated.PtoVta,
        tipo: associated.Tipo,
      }),
    ),
    cae: response.cae,
    caeVencimiento: isoDate(response.caeVencimiento),
    concepto: payload.Concepto,
    condicionVenta: text(options.condicionVenta?.trim()),
    cotizacion: toSixDecimals(payload.MonCotiz),
    detalleCompleto: true,
    documentos: emissionDocuments(
      { ...payload, CbteDesde: sentNumber, CbteHasta: sentNumber },
      'FECAESolicitar',
      response.raw,
    ),
    descripcion: text(options.descripcion),
    exentoCentavos: toCents(payload.ImpOpEx),
    extras: Object.keys(extras).length === 0 ? undefined : extras,
    fecha: arcaDateToIsoDate(payload.CbteFch),
    fuente: 'emitido',
    items: items && billingRecordItems(items),
    ivaCentavos: toCents(payload.ImpIVA),
    clienteId: options.clienteId,
    loteId: options.loteId,
    mismaMoneda: sameCurrency(payload.CanMisMonExt),
    moneda: text(payload.MonId),
    netoCentavos: toCents(payload.ImpNeto),
    noGravadoCentavos: toCents(payload.ImpTotConc),
    numero,
    observacionesArca: [...response.observaciones],
    opcionales: (payload.Opcionales ?? []).map((optional) =>
      defined({ opcionalId: optional.Id, valor: text(optional.Valor) }),
    ),
    periodoAsociadoDesde: isoDate(payload.PeriodoAsoc?.FchDesde),
    periodoAsociadoHasta: isoDate(payload.PeriodoAsoc?.FchHasta),
    puntoVenta: payload.PtoVta,
    receptorCondicionIva: payload.CondicionIVAReceptorId,
    receptorDomicilio: text(options.receptorDomicilio),
    receptorNombre: text(options.receptorNombre) ?? text(result.receiver?.name),
    receptorNumeroDocumento: String(payload.DocNro),
    receptorTipoDocumento: payload.DocTipo,
    resultado: text(response.resultado),
    servicio: 'wsfe',
    servicioDesde: isoDate(payload.FchServDesde),
    servicioHasta: isoDate(payload.FchServHasta),
    tipo: payload.CbteTipo,
    totalCentavos: toCents(payload.ImpTotal),
    // ARCLI no manda tributos en A/B/C: la lista vacía es "no tiene".
    tributos: [],
    tributosCentavos: toCents(payload.ImpTrib),
    vencimientoPago: isoDate(payload.FchVtoPago),
  });
}

/**
 * Lo emitido en la E y sus notas (WSFEX). WSFEX no tiene tipo de emisión: autoriza solo con CAE. Lo que no tiene columna
 * va en `extras` (voucher-record-export-extras.ts).
 */
export function recordFromExportEmission(
  result: { readonly display: ExportSavedDisplay } & Pick<ExportExecutionResult, 'dryRun' | 'payload' | 'response'>,
  options: RecordFromEmissionOptions = {},
): VoucherRecord | undefined {
  const { payload, response } = result;
  const numero = response.arcaNumber ?? payload.Cbte_nro;
  const extras = {
    ...issuerExtras(options.emisor),
    ...exportExtras({ paymentDate: payload.Fecha_pago, printedNames: printedNamesOf(result.display, payload) }),
  };

  if (result.dryRun || !response.cae) {
    return undefined;
  }

  return defined<VoucherRecord>({
    actividades: (payload.Actividades?.Actividad ?? []).map(({ Id }) => Id),
    asociados: (payload.Cmps_asoc?.Cmp_asoc ?? []).map((associated) => ({
      cuit: String(associated.Cbte_cuit),
      numero: associated.Cbte_nro,
      puntoVenta: associated.Cbte_punto_vta,
      tipo: associated.Cbte_tipo,
    })),
    cae: response.cae,
    caeVencimiento: isoDate(response.caeVencimiento),
    cotizacion: toSixDecimals(payload.Moneda_ctz),
    detalleCompleto: true,
    documentos: emissionDocuments(payload, 'FEXAuthorize', response.raw),
    exportacion: defined({
      formaPago: text(payload.Forma_pago),
      idSolicitud: payload.Id,
      idioma: payload.Idioma_cbte,
      incoterm: text(payload.Incoterms),
      incotermDescripcion: text(payload.Incoterms_Ds),
      observaciones: text(payload.Obs),
      observacionesComerciales: text(payload.Obs_comerciales),
      permisoExistente: text(payload.Permiso_existente),
      tipoExpo: payload.Tipo_expo,
    }),
    extras: Object.keys(extras).length === 0 ? undefined : extras,
    fecha: arcaDateToIsoDate(payload.Fecha_cbte),
    fuente: 'emitido',
    items: payload.Items.Item.map((item) =>
      itemRecord({
        code: item.Pro_codigo,
        description: item.Pro_ds,
        discount: item.Pro_bonificacion,
        quantity: item.Pro_qty,
        total: item.Pro_total_item,
        unit: item.Pro_umed,
        unitPrice: item.Pro_precio_uni,
      }),
    ),
    clienteId: options.clienteId,
    loteId: options.loteId,
    mismaMoneda: sameCurrency(payload.CanMisMonExt),
    moneda: text(payload.Moneda_Id),
    numero,
    observacionesArca: [...response.observaciones],
    permisos: (payload.Permisos?.Permiso ?? []).map((permit) => ({
      destino: permit.Dst_merc,
      permiso: permit.Id_permiso,
    })),
    puntoVenta: payload.Punto_vta,
    receptorCuitPais: payload.Cuit_pais_cliente === undefined ? undefined : String(payload.Cuit_pais_cliente),
    receptorDomicilio: text(payload.Domicilio_cliente),
    receptorIdImpositivo: text(payload.Id_impositivo),
    receptorNombre: text(payload.Cliente),
    receptorPais: payload.Dst_cmp,
    resultado: text(response.resultado),
    servicio: 'wsfex',
    tipo: payload.Cbte_Tipo,
    totalCentavos: toCents(payload.Imp_total),
  });
}

/** Un renglón de la E, que va a ARCA. */
function itemRecord(item: ExportIssuedItem): RecordItem {
  return defined({
    bonificacion: toSixDecimals(item.discount),
    cantidad: toSixDecimals(item.quantity),
    codigo: text(item.code),
    descripcion: text(item.description),
    enviadoAArca: true,
    precioUnitario: toSixDecimals(item.unitPrice),
    total: toSixDecimals(item.total),
    unidad: item.unit,
  });
}

/**
 * Un comprobante de A/B/C que trajo ARCA (`FECompConsultar`). Solo se guarda lo autorizado con CAE: con CAEA o sin
 * tipo de emisión (lo conservador), no (decisión 3). El tipo y el punto de venta son los de la consulta.
 */
export function recordFromIssuedVoucher(
  voucher: IssuedVoucher,
  scope: { readonly puntoVenta: number; readonly tipo: number },
): VoucherRecord | undefined {
  if (!voucher.cae || voucher.emissionType !== 'CAE') {
    return undefined;
  }

  return defined<VoucherRecord>({
    alicuotasIva: voucher.ivaAliquots?.map((iva) => ({
      alicuotaId: iva.id,
      baseCentavos: toCents(iva.base),
      importeCentavos: toCents(iva.amount),
    })),
    asociados: voucher.associatedVouchers?.map((associated) =>
      defined({
        cuit: associated.cuit,
        fecha: isoDate(associated.date),
        numero: associated.number,
        puntoVenta: associated.pointOfSale,
        tipo: associated.arcaType,
      }),
    ),
    cae: voucher.cae,
    caeVencimiento: isoDate(voucher.caeExpiration),
    concepto: voucher.concept,
    cotizacion: optionalSixDecimals(voucher.exchangeRate),
    detalleCompleto: true,
    exentoCentavos: optionalCents(voucher.exemptAmount),
    fecha: arcaDateToIsoDate(voucher.date),
    fuente: 'arca',
    ivaCentavos: toCents(voucher.ivaAmount),
    mismaMoneda: voucher.sameCurrency,
    moneda: text(voucher.currency),
    netoCentavos: toCents(voucher.netAmount),
    noGravadoCentavos: optionalCents(voucher.untaxedAmount),
    numero: voucher.number,
    observacionesArca: voucher.observations && [...voucher.observations],
    opcionales: voucher.optionals?.map((optional) => defined({ opcionalId: optional.id, valor: optional.value })),
    periodoAsociadoDesde: isoDate(voucher.associatedPeriod?.from),
    periodoAsociadoHasta: isoDate(voucher.associatedPeriod?.to),
    puntoVenta: scope.puntoVenta,
    receptorCondicionIva: voucher.receiverIvaConditionCode,
    // FECompConsultar informa siempre DocTipo y DocNro (obligatorios al emitir, manual WSFEv1, FECAESolicitar): 99 con
    // número 0 es el consumidor final sin identificar y se guarda tal cual; sin el tipo, el Libro IVA no la escribe.
    receptorNumeroDocumento: String(voucher.documentNumber),
    receptorTipoDocumento: voucher.documentTypeCode,
    resultado: text(voucher.result),
    servicio: 'wsfe',
    servicioDesde: isoDate(voucher.serviceFrom),
    servicioHasta: isoDate(voucher.serviceTo),
    tipo: scope.tipo,
    totalCentavos: toCents(voucher.total),
    tributos: voucher.taxes?.map((tax) =>
      defined({
        alicuota: new Big(tax.rate).toString(),
        baseCentavos: toCents(tax.base),
        descripcion: text(tax.description),
        importeCentavos: toCents(tax.amount),
        tributoId: tax.id,
      }),
    ),
    tributosCentavos: optionalCents(voucher.taxesAmount),
    vencimientoPago: isoDate(voucher.paymentDueDate),
  });
}

/**
 * Un comprobante E que trajo ARCA (`FEXGetCMP`). FEXGetCMP no tiene tipo de emisión: WSFEX solo autoriza con CAE, así
 * que con CAE se guarda. El tipo y el punto de venta son los de la consulta, como en A/B/C (services/arca pone 0 si
 * ARCA no los informa); país y cotización en 0 tampoco son algo que dijo ARCA y quedan sin saber.
 */
export function recordFromExportIssuedVoucher(
  voucher: ExportIssuedVoucher,
  scope: { readonly puntoVenta: number; readonly tipo: number },
): VoucherRecord | undefined {
  if (!voucher.cae) {
    return undefined;
  }

  const associated = voucher.associatedVoucher;
  const extras = exportExtras(voucher);

  return defined<VoucherRecord>({
    actividades: [...voucher.activities],
    asociados: associated
      ? [
          defined({
            cuit: associated.cuit === undefined ? undefined : String(associated.cuit),
            numero: associated.number,
            puntoVenta: associated.pointOfSale,
            tipo: associated.arcaType,
          }),
        ]
      : [],
    cae: voucher.cae,
    caeVencimiento: isoDate(voucher.caeExpiration),
    // 0 es lo que pone services/arca si ARCA no la informa: una cotización real nunca es 0.
    cotizacion: voucher.exchangeRate > 0 ? toSixDecimals(voucher.exchangeRate) : undefined,
    detalleCompleto: true,
    exportacion: defined({
      formaPago: text(voucher.paymentTerms),
      idioma: voucher.language,
      incoterm: text(voucher.incoterm),
      incotermDescripcion: text(voucher.incotermDescription),
      observaciones: text(voucher.observations),
      observacionesComerciales: text(voucher.commercialObservations),
      tipoExpo: voucher.exportType,
    }),
    extras: Object.keys(extras).length === 0 ? undefined : extras,
    fecha: arcaDateToIsoDate(voucher.date),
    fuente: 'arca',
    items: voucher.items?.map(itemRecord),
    mismaMoneda: voucher.sameCurrency,
    moneda: text(voucher.currencyCode),
    numero: voucher.number,
    permisos: voucher.permits?.map((permit) => defined({ destino: permit.destination, permiso: permit.permit })),
    puntoVenta: scope.puntoVenta,
    receptorCuitPais: voucher.clientCountryCuit === undefined ? undefined : String(voucher.clientCountryCuit),
    receptorDomicilio: text(voucher.clientAddress),
    receptorIdImpositivo: text(voucher.clientTaxId),
    receptorNombre: text(voucher.clientName),
    // 0 es lo que pone services/arca si ARCA no informa el destino: no es un país de la tabla.
    receptorPais: voucher.destinationCountry > 0 ? voucher.destinationCountry : undefined,
    resultado: text(voucher.result),
    servicio: 'wsfex',
    tipo: scope.tipo,
    totalCentavos: toCents(voucher.total),
  });
}

/**
 * Lo guardado de A/B/C con la forma de `FECompConsultar`, para mostrarlo con los presenters de siempre. Lo que no se
 * guardó no aparece; los obligatorios sin dato salen como los da services/arca cuando ARCA no los informa (documento
 * 99 número 0, importes en 0). Un registro sin el detalle completo no alcanza para mostrar: quien lo usa mira
 * `detalleCompleto` antes.
 */
export function issuedVoucherFromRecord(record: Omit<VoucherRecord, 'documentos'>): IssuedVoucher {
  const { periodoAsociadoDesde: from, periodoAsociadoHasta: to } = record;

  return defined<IssuedVoucher>({
    associatedPeriod: from && to ? { from: isoDateToArcaDate(from), to: isoDateToArcaDate(to) } : undefined,
    associatedVouchers: record.asociados?.map((associated) =>
      defined({
        arcaType: associated.tipo,
        cuit: associated.cuit,
        date: arcaDate(associated.fecha),
        number: associated.numero,
        pointOfSale: associated.puntoVenta,
      }),
    ),
    cae: record.cae,
    caeExpiration: arcaDate(record.caeVencimiento),
    concept: record.concepto,
    currency: record.moneda,
    date: isoDateToArcaDate(record.fecha),
    documentNumber: record.receptorNumeroDocumento === undefined ? 0 : Number(record.receptorNumeroDocumento),
    documentTypeCode: record.receptorTipoDocumento ?? 99,
    exchangeRate: fromDecimalText(record.cotizacion),
    exemptAmount: optionalPesos(record.exentoCentavos),
    ivaAliquots: record.alicuotasIva?.map((iva) => ({
      amount: fromCents(iva.importeCentavos),
      base: fromCents(iva.baseCentavos),
      id: iva.alicuotaId,
    })),
    ivaAmount: fromCents(record.ivaCentavos ?? 0),
    netAmount: fromCents(record.netoCentavos ?? 0),
    number: record.numero,
    observations: record.observacionesArca && [...record.observacionesArca],
    optionals: record.opcionales?.map((optional) => ({ id: optional.opcionalId, value: optional.valor ?? '' })),
    paymentDueDate: arcaDate(record.vencimientoPago),
    receiverIvaConditionCode: record.receptorCondicionIva,
    receiverName: record.receptorNombre,
    result: record.resultado,
    sameCurrency: record.mismaMoneda,
    serviceFrom: arcaDate(record.servicioDesde),
    serviceTo: arcaDate(record.servicioHasta),
    taxes: record.tributos?.map((tax) =>
      defined({
        amount: fromCents(tax.importeCentavos),
        base: fromCents(tax.baseCentavos ?? 0),
        description: tax.descripcion,
        id: tax.tributoId,
        rate: fromDecimalText(tax.alicuota) ?? 0,
      }),
    ),
    taxesAmount: optionalPesos(record.tributosCentavos),
    total: fromCents(record.totalCentavos),
    untaxedAmount: optionalPesos(record.noGravadoCentavos),
  });
}

const isExportType = (value: number | undefined): value is ExportType =>
  EXPORT_TYPE_VALUES.some((type) => type === value);

/**
 * Lo guardado de la E con la forma de `FEXGetCMP`. Los obligatorios sin dato salen como los da services/arca (texto
 * vacío, 0); sin tipo de exportación, el de por defecto. Como en A/B/C, quien lo usa mira `detalleCompleto` antes.
 */
export function exportIssuedVoucherFromRecord(record: Omit<VoucherRecord, 'documentos'>): ExportIssuedVoucher {
  const exportData = record.exportacion ?? {};
  const [associated] = record.asociados ?? [];
  const { paymentDate, printedNames } = exportExtrasOf(record);

  return defined<ExportIssuedVoucher>({
    activities: [...(record.actividades ?? [])],
    arcaType: record.tipo,
    associatedVoucher:
      associated &&
      defined({
        arcaType: associated.tipo,
        cuit: associated.cuit === undefined ? undefined : Number(associated.cuit),
        number: associated.numero,
        pointOfSale: associated.puntoVenta,
      }),
    cae: record.cae,
    caeExpiration: arcaDate(record.caeVencimiento),
    clientAddress: record.receptorDomicilio ?? '',
    clientCountryCuit: record.receptorCuitPais === undefined ? undefined : Number(record.receptorCuitPais),
    clientName: record.receptorNombre ?? '',
    clientTaxId: record.receptorIdImpositivo,
    commercialObservations: exportData.observacionesComerciales,
    currencyCode: record.moneda ?? '',
    date: isoDateToArcaDate(record.fecha),
    destinationCountry: record.receptorPais ?? 0,
    exchangeRate: fromDecimalText(record.cotizacion) ?? 0,
    exportType: isExportType(exportData.tipoExpo) ? exportData.tipoExpo : DEFAULT_EXPORT_TYPE,
    incoterm: exportData.incoterm,
    incotermDescription: exportData.incotermDescripcion,
    items: record.items?.map((item) =>
      defined<ExportIssuedItem>({
        code: item.codigo,
        description: item.descripcion ?? '',
        discount: fromDecimalText(item.bonificacion) ?? 0,
        quantity: fromDecimalText(item.cantidad) ?? 0,
        total: fromDecimalText(item.total) ?? 0,
        unit: item.unidad ?? DEFAULT_EXPORT_UNIT_CODE,
        unitPrice: fromDecimalText(item.precioUnitario) ?? 0,
      }),
    ),
    language: exportData.idioma,
    number: record.numero,
    observations: exportData.observaciones,
    paymentDate,
    paymentTerms: exportData.formaPago,
    permits: record.permisos?.map((permit) => defined({ destination: permit.destino, permit: permit.permiso })),
    pointOfSale: record.puntoVenta,
    printedNames,
    result: record.resultado,
    sameCurrency: record.mismaMoneda,
    total: fromCents(record.totalCentavos),
  });
}
