import { InputValidationError } from '../../lib/errors/app-error';
import type { BillingItem } from '../billing/billing.items';
import { billingCommandFields } from '../billing/billing.schemas';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import type { UnnumberedVoucherRequest } from '../billing/voucher-request';
import { conceptCode, CONSUMER_DOCUMENT_TYPE_CODE } from '../catalog/arca-codes';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { formatMoneyLabel } from '../catalog/labels';
import type { ArcliConfig } from '../config/config.schemas';
import type { IssuedVoucher } from '../vouchers/voucher-history';
import type { VoucherDetail } from '../vouchers/voucher-query';
import { savedIssuerOf } from '../vouchers/voucher-record-issuer';
import { billingItemsOf } from '../vouchers/voucher-record-items';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

import { PdfError } from './pdf.errors';
import type { BillingPdfInput } from './pdf-generation';
import { listMissingIssuerKeys } from './pdf-issuer';

/*
 * El PDF de un A, B o C ya emitido (`arcli pdf generar` y Mis comprobantes); el de la E, en issued-export-pdf.ts. No es otro camino: arma lo mismo que
 * tiene quien acaba de emitir (el resultado, los datos que solo van en el PDF y la config con el emisor), y de ahí en
 * más es el PDF de siempre (`billingPdfVoucher` y `generatePdfs`).
 */

type IssuedDetail = Extract<VoucherDetail, { service: 'wsfe' }>;

/**
 * Por qué ARCLI no arma el PDF de un A, B o C ya emitido, o `undefined` si lo arma. ARCLI no emite ninguno de estos
 * (vienen de otro sistema) y el PDF diría algo distinto de lo que ARCA autorizó: el de un CAEA saldría como CAE, también
 * en el QR, y el de uno con tributos, sin detallarlos.
 */
export function issuedPdfObstacle({ currency, emissionType, taxesAmount = 0 }: IssuedVoucher): string | undefined {
  if (emissionType === 'CAEA') {
    return 'ARCLI todavía no arma el PDF de un comprobante autorizado con CAEA.';
  }

  return taxesAmount > 0
    ? `ARCLI todavía no arma el PDF de un comprobante con otros tributos, como percepciones: este tiene ${formatMoneyLabel(taxesAmount, currency ?? ARCA_LOCAL_CURRENCY_CODE)}.`
    : undefined;
}

/** El único lugar que rechaza un comprobante ya consultado. En la E no hay qué rechazar: WSFEX no tiene CAEA ni tributos. */
export function assertIssuedPdfSupported(voucher: IssuedVoucher): void {
  const obstacle = issuedPdfObstacle(voucher);

  if (obstacle) {
    throw new PdfError('PDF_GENERATION_ERROR', obstacle, {
      suggestion: 'El comprobante está emitido: pedí el PDF en el sistema con el que lo emitiste.',
    });
  }
}

/** El ítem que cambia `--descripcion` en uno ya emitido: con más de uno no se sabe cuál. */
export function singleItemToDescribe<T>(items: readonly T[]): T {
  const [item] = items;

  if (items.length !== 1 || !item) {
    throw new InputValidationError(
      `Este comprobante tiene ${items.length} ítems: \`--descripcion\` cambia la descripción solo cuando hay uno.`,
    );
  }

  return item;
}

/** Lo que lleva el PDF, ARCA no tiene y no se sabe. */
export type MissingPdfData = 'condicionVenta' | 'descripcion' | 'receptorDomicilio' | 'receptorNombre';

/** Lo que pasa quien pide el PDF: la descripción, el receptor y la condición de venta, con las reglas de la emisión. */
export const issuedPdfInputSchema = billingCommandFields.pick({
  pdfDescription: true,
  receiverAddress: true,
  receiverName: true,
  saleCondition: true,
});

export interface IssuedPdf {
  /** La de hoy, con el emisor de cuando se emitió. */
  readonly config: ArcliConfig;
  readonly input: BillingPdfInput;
  /** Con `condicionVenta`, no se sabe si llevaba una: `input` no la trae y vale la de la config, si hay. */
  readonly missing: readonly MissingPdfData[];
  readonly result: BillingExecutionResult;
}

/**
 * Lo consultado con la forma del resultado de la emisión. Lo que ARCA puede no informar en uno viejo o de otro sistema:
 * la condición de IVA del receptor queda en 0 (el PDF no la dice) y el CUIT de un asociado es el del emisor, que es lo
 * que vale si no se manda (WSFEv1, `CbtesAsoc.Cuit`).
 */
function resultOfIssued(detail: IssuedDetail, cuit: string | undefined): BillingExecutionResult {
  const { environment, pointOfSale, voucher, voucherKind } = detail;
  const associated = voucher.associatedVouchers ?? [];

  return {
    dryRun: false,
    environment,
    payload: {
      CanMisMonExt: voucher.sameCurrency === undefined ? undefined : voucher.sameCurrency ? 'S' : 'N',
      CantReg: 1,
      CbteFch: voucher.date,
      // Sin asociados, sin la clave, como al emitir.
      CbtesAsoc:
        associated.length > 0
          ? associated.map(({ arcaType, cuit: issuer, date, number, pointOfSale: associatedPointOfSale }) => ({
              CbteFch: date,
              Cuit: issuer ?? cuit ?? '',
              Nro: number,
              PtoVta: associatedPointOfSale,
              Tipo: arcaType,
            }))
          : undefined,
      CbteTipo: voucherKind.arcaType,
      Concepto: voucher.concept ?? conceptCode('productos'),
      CondicionIVAReceptorId: voucher.receiverIvaConditionCode ?? 0,
      DocNro: voucher.documentNumber,
      DocTipo: voucher.documentTypeCode,
      FchServDesde: voucher.serviceFrom,
      FchServHasta: voucher.serviceTo,
      FchVtoPago: voucher.paymentDueDate,
      ImpIVA: voucher.ivaAmount,
      ImpNeto: voucher.netAmount,
      ImpOpEx: voucher.exemptAmount ?? 0,
      ImpTotConc: voucher.untaxedAmount ?? 0,
      ImpTotal: voucher.total,
      ImpTrib: voucher.taxesAmount ?? 0,
      Iva: voucher.ivaAliquots?.map(({ amount, base, id }) => ({ BaseImp: base, Id: id, Importe: amount })),
      MonCotiz: voucher.exchangeRate ?? 1,
      MonId: voucher.currency ?? ARCA_LOCAL_CURRENCY_CODE,
      Opcionales: voucher.optionals?.map(({ id, value }) => ({ Id: id, Valor: value })),
      PeriodoAsoc: voucher.associatedPeriod && {
        FchDesde: voucher.associatedPeriod.from,
        FchHasta: voucher.associatedPeriod.to,
      },
      PtoVta: pointOfSale,
    } satisfies UnnumberedVoucherRequest,
    response: {
      arcaNumber: voucher.number,
      cae: voucher.cae ?? null,
      caeVencimiento: voucher.caeExpiration ?? null,
      errors: [],
      events: [],
      observacion: null,
      observaciones: [...(voucher.observations ?? [])],
      raw: null,
      resultado: voucher.result ?? null,
      status: 'aprobado',
      suggestions: [],
    },
    voucherKind,
    voucherNumber: voucher.number,
  };
}

/**
 * El emisor como estaba al emitir. Guardado con los datos obligatorios, es ese: lo que no tiene (IIBB, condición de IVA)
 * no estaba configurado, y no se completa con lo de hoy. Si le falta alguno, o no se guardó, lo que falta sale de la
 * config. El logo, siempre de la config: no se guarda. El pago en CBU informada, de la config si no se guardó un sí: así
 * quien no lo había configurado, o tenía `no`, lo corrige y rehace el PDF.
 */
export function issuerAtEmission(config: ArcliConfig, record: StoredVoucherRecord | undefined): ArcliConfig['emisor'] {
  const saved = record && savedIssuerOf(record);

  if (!saved) {
    return config.emisor;
  }

  const complete = listMissingIssuerKeys({ cuit: config.cuit, emisor: saved }).every((key) => key === 'cuit');

  return complete
    ? {
        ...saved,
        logo: config.emisor.logo,
        pagoEnCbuInformada: saved.pagoEnCbuInformada ?? config.emisor.pagoEnCbuInformada,
      }
    : { ...config.emisor, ...saved };
}

/** Con la descripción pasada a mano, que gana: cambia la de su único ítem. */
function itemsWithTyped(items: BillingItem[] | undefined, description: string | undefined): BillingItem[] | undefined {
  if (!items || !description) {
    return items;
  }

  return [{ ...singleItemToDescribe(items), description }];
}

/**
 * Lo que hace falta para el PDF de `detail`, consultado en ARCA o en lo guardado. `record` es lo guardado de ese mismo
 * comprobante, si está: de ahí sale lo que ARCA no tiene. `typed` es lo que pasa quien lo pide, que gana y no se guarda.
 */
export function issuedPdf(options: {
  readonly config: ArcliConfig;
  readonly detail: IssuedDetail;
  readonly record?: StoredVoucherRecord;
  readonly typed?: BillingPdfInput;
}): IssuedPdf {
  const { config, detail, record, typed = {} } = options;
  const items = itemsWithTyped(record && billingItemsOf(record), typed.pdfDescription);
  const { documentNumber, documentTypeCode } = detail.voucher;
  // El emisor y la condición de venta se guardan juntos al emitir: con el emisor, que falte la condición es que no tenía.
  const saleConditionKnown =
    typed.saleCondition !== undefined ||
    record?.condicionVenta !== undefined ||
    (record !== undefined && savedIssuerOf(record) !== undefined);
  const input: BillingPdfInput = {
    pdfDescription: typed.pdfDescription ?? record?.descripcion,
    receiverAddress: typed.receiverAddress ?? record?.receptorDomicilio,
    receiverName: typed.receiverName ?? record?.receptorNombre,
    saleCondition: typed.saleCondition ?? record?.condicionVenta ?? (saleConditionKnown ? null : undefined),
  };
  // A consumidor final sin identificar no le faltan el nombre ni el domicilio: el PDF dice "Consumidor Final".
  const unidentified = documentTypeCode === CONSUMER_DOCUMENT_TYPE_CODE && documentNumber === 0;

  return {
    config: { ...config, emisor: issuerAtEmission(config, record) },
    input,
    missing: [
      ...(input.pdfDescription || items ? [] : (['descripcion'] as const)),
      ...(input.receiverName || unidentified ? [] : (['receptorNombre'] as const)),
      ...(input.receiverAddress || unidentified ? [] : (['receptorDomicilio'] as const)),
      ...(saleConditionKnown ? [] : (['condicionVenta'] as const)),
    ],
    result: { ...resultOfIssued(detail, config.cuit), items },
  };
}
