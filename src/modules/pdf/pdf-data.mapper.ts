import Big from 'big.js';

import { roundToCents } from '../../lib/numbers/argentine-amount';
import { resolveIvaRateLabel } from '../billing/billing.amounts';
import { FCE_OPTIONAL_IDS, FCE_TRANSFER_MODE_NAMES } from '../billing/billing.fce';
import { type BillingItem, billingItemText } from '../billing/billing.items';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import { DEFAULT_PDF_DESCRIPTION } from '../billing/pdf-description';
import type { VoucherRequestIva, VoucherRequestOptional } from '../billing/voucher-request';
import {
  conceptCode,
  CONSUMER_DOCUMENT_TYPE_CODE,
  documentTypeLabel,
  ivaRateFactor,
  ivaRateFromId,
} from '../catalog/arca-codes';
import { findArcaCurrency, toIsoCurrencyCode } from '../catalog/currency-codes';
import { DEFAULT_EXPORT_UNIT_CODE, SERVICES_EXPORT_TYPE } from '../catalog/export-values';
import { formatIvaConditionLabel } from '../catalog/labels';
import { formatSaleCondition } from '../catalog/sale-condition';
import { DEFAULT_UNIT, unitForQuantity } from '../catalog/units';
import { discriminatesIva, isReceipt } from '../catalog/voucher-kind-map';
import type { ExportExecutionResult } from '../export/export.types';
import { itemAmount } from '../vouchers/voucher-item';

import { PdfError } from './pdf.errors';
import type {
  InvoicePdfData,
  InvoicePdfFce,
  InvoicePdfIssuer,
  InvoicePdfItem,
  InvoicePdfIva,
  PdfVoucherExtras,
} from './pdf.types';
import { buildPdfLegends, EXPORT_IVA_LEGEND, voucherLetterLegend } from './pdf-legends';
import { paymentAccountData } from './pdf-payment-account';

/**
 * El nombre del tipo de documento, el que usa `@arcli/pdf` para calcular el tipo del QR (`CUIT`, `CUIL`,
 * `DNI`). El consumidor final no tiene nombre ahi: sale con su codigo.
 */
function documentTypeName(code: number): string {
  return (code === CONSUMER_DOCUMENT_TYPE_CODE ? undefined : documentTypeLabel(code)) ?? String(code);
}

/** Un solo guion para el dato que falta. */
export const EMPTY_PDF_TEXT = '-';

function capitalizeWords(value: string): string {
  return value.replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => `${space}${letter.toUpperCase()}`);
}

/** "10,5%" -> 10.5 */
function resolveIvaRateNumber(aliquotId: number): number | undefined {
  const label = resolveIvaRateLabel(aliquotId);

  return label ? Number(label.replaceAll('%', '').replaceAll(',', '.')) : undefined;
}

// `@arcli/pdf` reconoce cada alicuota por su `id`; la descripcion sale solo si no conoce el codigo.
function buildIvaEntries(iva: readonly VoucherRequestIva[] | undefined): InvoicePdfIva[] {
  return (iva ?? []).map((entry) => ({
    descripcion: resolveIvaRateLabel(entry.Id) ?? `código ${entry.Id}`,
    id: entry.Id,
    importe: entry.Importe,
  }));
}

/** Los decimales del precio unitario neto de la A: los menos que alcancen. */
const NET_PRICE_DECIMALS = [2, 3, 4, 5, 6] as const;

/**
 * El precio unitario neto con los menos decimales con los que cantidad x precio, redondeado al centavo, da el subtotal
 * del renglon. Sale de dividir el subtotal; con menos de una unidad eso agranda el redondeo, asi que antes se prueba el
 * precio escrito sin IVA. Hasta 10.000 unidades siempre hay uno; con mas, si ni con 6 da, va el mas cercano con 6.
 */
function netUnitPrice(quantity: number, writtenNet: Big, subtotal: Big): number {
  const divided = subtotal.div(quantity);
  const bases = quantity < 1 ? [writtenNet, divided] : [divided];
  const price = NET_PRICE_DECIMALS.flatMap((decimals) =>
    bases.map((base) => base.round(decimals, Big.roundHalfUp)),
  ).find((candidate) => candidate.times(quantity).round(2, Big.roundHalfUp).eq(subtotal));

  return (price ?? divided.round(6, Big.roundHalfUp)).toNumber();
}

/**
 * Los items escritos, con el precio con IVA incluido. La A discrimina el IVA (`iva`): cada renglon va con su neto,
 * redondeado al centavo, y lo que falta o sobra para el neto que recibio ARCA va en el ultimo que no es sin cargo. Asi
 * suman exacto lo que dice el comprobante. En las demas letras y en los recibos van como se escribieron.
 */
function buildWrittenItems(items: readonly BillingItem[], iva: VoucherRequestIva | undefined): InvoicePdfItem[] {
  const rate = iva && ivaRateFromId(iva.Id);
  const factor = new Big(rate ? ivaRateFactor(rate) : 0).plus(1);
  const subtotals = items.map((item) => itemAmount(item).div(factor).round(2, Big.roundHalfUp));

  if (iva) {
    const last = items.findLastIndex((item) => itemAmount(item).gt(0));
    const difference = subtotals.reduce((left, subtotal) => left.minus(subtotal), new Big(iva.BaseImp));

    subtotals[last] = difference.plus(subtotals[last] ?? 0);
  }

  return items.map((item, index) => {
    const subtotal = subtotals[index] ?? new Big(0);

    return {
      alicuotaIva: iva && resolveIvaRateNumber(iva.Id),
      cantidad: item.quantity,
      descripcion: billingItemText(item),
      precioUnitario: iva ? netUnitPrice(item.quantity, new Big(item.unitPrice).div(factor), subtotal) : item.unitPrice,
      subtotal: subtotal.toNumber(),
      unidadMedida: unitForQuantity(item.unit ?? DEFAULT_UNIT, item.quantity),
    };
  });
}

/**
 * wsfe no guarda items: se arma un renglon por alicuota con la descripcion del usuario, o uno solo con
 * el total cuando no se discrimina IVA (letra C). Exento y no gravado van en renglones aparte.
 */
function buildItems(result: BillingExecutionResult, description: string): InvoicePdfItem[] {
  const { items: written, payload, voucherKind } = result;

  if (written) {
    // El recibo no discrimina el IVA en el detalle: dice la suma recibida, asi que sus items van con el IVA incluido.
    const netOfIva = voucherKind.letter === 'a' && !isReceipt(voucherKind);

    return buildWrittenItems(written, netOfIva ? payload.Iva?.[0] : undefined);
  }

  const line = (subtotal: number, alicuotaIva?: number, suffix = ''): InvoicePdfItem => ({
    alicuotaIva,
    cantidad: 1,
    descripcion: `${description}${suffix}`,
    precioUnitario: subtotal,
    subtotal,
    unidadMedida: DEFAULT_UNIT,
  });

  if (!discriminatesIva(voucherKind.letter)) {
    return [line(payload.ImpTotal)];
  }

  // La B no discrimina IVA: cada renglon va con el IVA incluido, como lo ve el cliente.
  const includesIva = voucherKind.letter === 'b';
  const items = (payload.Iva ?? []).map((entry) =>
    includesIva
      ? line(roundToCents(entry.BaseImp + entry.Importe))
      : line(entry.BaseImp, resolveIvaRateNumber(entry.Id)),
  );

  if (payload.ImpOpEx > 0) {
    items.push(line(payload.ImpOpEx, undefined, ' (exento)'));
  }

  if (payload.ImpTotConc > 0) {
    items.push(line(payload.ImpTotConc, undefined, ' (no gravado)'));
  }

  return items.length > 0 ? items : [line(payload.ImpTotal)];
}

/** La moneda para `@arcli/pdf`: con el ISO y el nombre de la tabla de ARCLI, porque el paquete conoce solo algunas. */
function currencyFields(arcaCode: string): Pick<InvoicePdfData, 'moneda' | 'monedaIso' | 'monedaNombre'> {
  const currency = findArcaCurrency(arcaCode);

  return { moneda: arcaCode, monedaIso: currency?.iso, monedaNombre: currency?.name };
}

/** Los datos de la FCE salen de sus `Opcionales`: CBU, alias y transferencia, o la anulación en las notas. */
function buildFce(optionals: readonly VoucherRequestOptional[] | undefined): InvoicePdfFce | undefined {
  const valueOf = (id: string) => optionals?.find((optional) => optional.Id === id)?.Valor.trim() || undefined;
  const cancellation = valueOf(FCE_OPTIONAL_IDS.cancellation);
  const cbu = valueOf(FCE_OPTIONAL_IDS.cbu);
  const cbuAlias = valueOf(FCE_OPTIONAL_IDS.cbuAlias);
  const transferMode = valueOf(FCE_OPTIONAL_IDS.transferMode);
  const transferName = Object.entries(FCE_TRANSFER_MODE_NAMES).find(([mode]) => mode === transferMode?.toLowerCase());

  return (cancellation ?? cbu ?? cbuAlias ?? transferMode) === undefined
    ? undefined
    : {
        anulacion: cancellation === undefined ? undefined : cancellation === 'S',
        cbu,
        cbuAlias,
        transferencia: transferName ? `${transferMode} - ${transferName[1]}` : transferMode,
      };
}

function requireCae(response: { readonly cae: string | null; readonly caeVencimiento: string | null }) {
  const { cae, caeVencimiento } = response;

  if (!cae) {
    throw new PdfError('PDF_GENERATION_ERROR', 'El comprobante no tiene CAE: no se puede generar el PDF.');
  }

  if (!caeVencimiento) {
    throw new PdfError(
      'PDF_GENERATION_ERROR',
      'ARCA no informó el vencimiento del CAE: no se puede generar el PDF. El comprobante está emitido.',
    );
  }

  return { cae, caeVencimiento };
}

/** ARCA asigna el numero al emitir: sale de la respuesta o, si no se puede leer, es el que se le mando. */
function resolveVoucherNumber(result: BillingExecutionResult): number {
  const number = result.response.arcaNumber ?? result.voucherNumber;

  if (!number) {
    throw new PdfError('PDF_GENERATION_ERROR', 'La respuesta de ARCA no trae el número del comprobante.');
  }

  return number;
}

export function mapBillingResultToPdfData(
  result: BillingExecutionResult,
  issuer: InvoicePdfIssuer,
  extras: PdfVoucherExtras = {},
): InvoicePdfData {
  const { payload, response, voucherKind } = result;

  const { cae, caeVencimiento } = requireCae(response);

  const number = resolveVoucherNumber(result);
  const isConsumer = payload.DocTipo === CONSUMER_DOCUMENT_TYPE_CODE;
  const isUnidentified = isConsumer && !payload.DocNro;
  const fce = buildFce(payload.Opcionales);
  const iva = discriminatesIva(voucherKind.letter) ? buildIvaEntries(payload.Iva) : [];

  return {
    cae,
    caeFechaVencimiento: caeVencimiento,
    ...(isReceipt(voucherKind) ? { cbteDescripcion: 'RECIBO' } : {}),
    ...(isReceipt(voucherKind) && result.items ? { conceptoDetallado: true } : {}),
    cbteDesde: number,
    cbteFecha: payload.CbteFch,
    cbteLetra: voucherKind.letter.toUpperCase(),
    cbteTipo: voucherKind.arcaType,
    cbtesAsociados: payload.CbtesAsoc?.map((voucher) => ({
      fecha: voucher.CbteFch,
      numero: voucher.Nro,
      puntoVenta: voucher.PtoVta,
      tipo: voucher.Tipo,
    })),
    concepto: payload.Concepto,
    condicionVenta: formatSaleCondition(extras.condicionVenta),
    cotizacion: payload.MonCotiz,
    ...paymentAccountData(voucherKind, fce, extras.cuenta),
    emisor: issuer,
    fce,
    fechaServicioDesde: payload.FchServDesde,
    fechaServicioHasta: payload.FchServHasta,
    fechaVtoPago: payload.FchVtoPago,
    importeExento: payload.ImpOpEx || undefined,
    // El PDF muestra este importe como "Subtotal" en la B y como neto gravado en la A.
    importeNetoGravado: !discriminatesIva(voucherKind.letter)
      ? payload.ImpTotal
      : voucherKind.letter === 'b'
        ? roundToCents(payload.ImpTotal - payload.ImpTrib)
        : payload.ImpNeto,
    importeNetoNoGravado: payload.ImpTotConc || undefined,
    importeTotal: roundToCents(payload.ImpTotal),
    items: buildItems(result, extras.descripcion?.trim() || DEFAULT_PDF_DESCRIPTION),
    iva: iva.length > 0 ? iva : undefined,
    leyendaLetra: voucherLetterLegend(voucherKind, extras.facturaA),
    ...currencyFields(payload.MonId),
    ...buildPdfLegends(result),
    periodoAsociado: payload.PeriodoAsoc && {
      desde: payload.PeriodoAsoc.FchDesde,
      hasta: payload.PeriodoAsoc.FchHasta,
    },
    puntoVenta: payload.PtoVta,
    receptor: {
      // 0 no es una condicion: uno de antes de que ARCA la pidiera, que no la informo.
      condicionIva: payload.CondicionIVAReceptorId
        ? capitalizeWords(formatIvaConditionLabel(payload.CondicionIVAReceptorId))
        : EMPTY_PDF_TEXT,
      // Consumidor final sin documento: el QR igual sale con tipo 99 y numero 0 (`Number(nro) || 0`).
      documentoNro: isUnidentified ? EMPTY_PDF_TEXT : String(payload.DocNro),
      documentoTipo: isUnidentified ? 'Documento' : documentTypeName(payload.DocTipo),
      domicilio: extras.receptorDomicilio?.trim() || EMPTY_PDF_TEXT,
      razonSocial: extras.receptorNombre?.trim() || (isConsumer ? 'Consumidor Final' : EMPTY_PDF_TEXT),
    },
  };
}

/** En WSFEX el numero tambien lo asigna ARCA al autorizar. */
function resolveExportVoucherNumber(result: ExportExecutionResult): number {
  const number = result.response.arcaNumber || result.payload.Cbte_nro;

  if (!number) {
    throw new PdfError('PDF_GENERATION_ERROR', 'La respuesta de ARCA no trae el número del comprobante.');
  }

  return number;
}

/**
 * WSFEX usa sus propios codigos de moneda (`DOL`, `060`), pero la E de Comprobantes en linea muestra la divisa con
 * el codigo ISO: "USD - Dólar Estadounidense". Las que no tienen ISO salen con el codigo de WSFEX.
 */
function formatExportDivisa(result: ExportExecutionResult): string {
  const isoCode = toIsoCurrencyCode(result.payload.Moneda_Id);

  return result.display.currencyName ? `${isoCode} - ${result.display.currencyName}` : isoCode;
}

/**
 * Como en ARCA: "55000004242 (POLONIA - Persona Jurídica)", con el tipo de entidad de la tabla DST_CUIT. Sin CUIT del
 * pais (la E va solo con el ID impositivo, error 1580) no hay que mostrar.
 */
function formatExportCountryCuit(result: ExportExecutionResult): string | undefined {
  const { Cuit_pais_cliente: cuit } = result.payload;

  if (cuit === undefined) {
    return undefined;
  }

  const name = result.display.countryCuitName ?? result.display.countryName;

  return name ? `${cuit} (${name})` : String(cuit);
}

function formatExportIncoterm(payload: ExportExecutionResult['payload']): string | undefined {
  const code = payload.Incoterms.trim();
  const description = payload.Incoterms_Ds.trim();

  if (!code) {
    return undefined;
  }

  return description && description.toUpperCase() !== code.toUpperCase() ? `${code} - ${description}` : code;
}

/**
 * La letra E tiene su propio diseño en `@arcli/pdf`: destino, divisa, forma y fecha de pago, incoterm y la leyenda
 * de IVA exento, con los items reales de WSFEX. `concepto` e `importeNetoGravado` los pide el tipo, pero la E no los
 * muestra.
 */
export function mapExportResultToPdfData(result: ExportExecutionResult, issuer: InvoicePdfIssuer): InvoicePdfData {
  const { display, payload, response } = result;

  const { cae, caeVencimiento } = requireCae(response);

  const number = resolveExportVoucherNumber(result);
  const items: InvoicePdfItem[] = payload.Items.Item.map((item) => ({
    cantidad: item.Pro_qty,
    codigo: item.Pro_codigo || undefined,
    descripcion: item.Pro_ds,
    precioUnitario: item.Pro_precio_uni,
    subtotal: item.Pro_total_item,
    unidadMedida:
      display.unitNames[item.Pro_umed] ??
      (item.Pro_umed === DEFAULT_EXPORT_UNIT_CODE ? DEFAULT_UNIT : String(item.Pro_umed)),
  }));
  const observaciones = [payload.Obs_comerciales, payload.Obs].map((value) => value.trim()).filter(Boolean);

  return {
    cae,
    caeFechaVencimiento: caeVencimiento,
    cbteDesde: number,
    cbteFecha: payload.Fecha_cbte,
    cbteDescripcion: result.voucherKind.pdfTitle,
    cbteLetra: result.voucherKind.letter.toUpperCase(),
    cbteTipo: payload.Cbte_Tipo,
    cbtesAsociados: payload.Cmps_asoc?.Cmp_asoc.map((voucher) => ({
      fecha: display.associatedVoucher?.date,
      numero: voucher.Cbte_nro,
      puntoVenta: voucher.Cbte_punto_vta,
      tipo: voucher.Cbte_tipo,
    })),
    concepto: conceptCode(payload.Tipo_expo === SERVICES_EXPORT_TYPE ? 'servicios' : 'productos'),
    condicionIvaExportacion: EXPORT_IVA_LEGEND,
    cotizacion: payload.Moneda_ctz,
    destinoComprobante: display.countryName ?? String(payload.Dst_cmp),
    divisa: formatExportDivisa(result),
    emisor: issuer,
    fechaPago: payload.Fecha_pago,
    formaPago: payload.Forma_pago,
    importeNetoGravado: payload.Imp_total,
    importeTotal: roundToCents(payload.Imp_total),
    incoterms: formatExportIncoterm(payload),
    items,
    ...currencyFields(payload.Moneda_Id),
    observaciones: observaciones.length > 0 ? observaciones.join(' · ') : undefined,
    puntoVenta: payload.Punto_vta,
    receptor: {
      condicionIva: 'Cliente del exterior',
      cuitPais: formatExportCountryCuit(result),
      // Sin CUIT del pais, el documento del cliente es su ID impositivo.
      documentoNro: payload.Cuit_pais_cliente === undefined ? payload.Id_impositivo : String(payload.Cuit_pais_cliente),
      documentoTipo: payload.Cuit_pais_cliente === undefined ? 'Otro' : 'CUIT',
      domicilio: payload.Domicilio_cliente,
      idImpositivo: payload.Id_impositivo || undefined,
      razonSocial: payload.Cliente,
    },
  };
}
