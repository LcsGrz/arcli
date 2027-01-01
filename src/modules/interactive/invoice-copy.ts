import Big from 'big.js';

import { joinWithAnd } from '../../lib/text/join-with-and';
import { isForeignCurrency } from '../billing/billing.currency';
import { FCE_OPTIONAL_IDS } from '../billing/billing.fce';
import { conceptFromCode, documentTypeFromCode, ivaRateFromId } from '../catalog/arca-codes';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { discriminatesIva } from '../catalog/voucher-kind-map';
import { formatVoucherSubject } from '../catalog/voucher-names';
import type {
  BillingConcept,
  BillingDocumentType,
  BillingIvaCondition,
  BillingIvaRate,
} from '../catalog/voucher-values';
import { inferIvaRate, type IssuedVoucher } from '../vouchers/voucher-history';
import { formatReceiver } from '../vouchers/voucher-history.presenter';

import type { CopyableInvoice } from './billing-items';
import { receiverChoices } from './choices';
import type { IvaRateAmounts } from './iva-rate';

/** Lo que se puede copiar de una factura emitida para repetirla o para una nota sobre ella. */
export interface InvoiceCopy {
  /** Codigo ARCA (`PES`, `DOL`…). Una nota va en la moneda de su factura. */
  readonly currencyCode: string;
  readonly exchangeRate?: number;
  readonly exemptAmount?: number;
  readonly ivaRate?: BillingIvaRate;
  /** Con varias alicuotas, lo que va a cada una IVA incluido, como `--alicuota TASA:MONTO` repetido. */
  readonly ivaRateAmounts?: IvaRateAmounts;
  /** Por que no se puede reproducir el total exacto; sin motivo, se puede. */
  readonly limitation?: string;
  readonly untaxedAmount?: number;
}

/**
 * Las alicuotas de la factura (`Iva` de FECompConsultar) con su importe IVA incluido, si tiene mas de una, todas con
 * una tasa que ARCLI conoce, y suman su neto y su IVA. Si no, `undefined`.
 */
function copyIvaRateAmounts(invoice: IssuedVoucher): IvaRateAmounts | undefined {
  const aliquots = invoice.ivaAliquots ?? [];
  const rateAmounts = aliquots.flatMap((aliquot) => {
    const rate = ivaRateFromId(aliquot.id);

    return rate ? [{ amount: new Big(aliquot.base).plus(aliquot.amount).toNumber(), rate }] : [];
  });
  const sum = (key: 'amount' | 'base') => aliquots.reduce((total, aliquot) => total.plus(aliquot[key]), new Big(0));

  return aliquots.length > 1 &&
    rateAmounts.length === aliquots.length &&
    sum('base').eq(invoice.netAmount) &&
    sum('amount').eq(invoice.ivaAmount)
    ? rateAmounts
    : undefined;
}

/**
 * ARCA devuelve los totales de la factura y el detalle por alicuota: con una se deduce de los totales y con varias se
 * copian de su detalle. Con tributos (que ARCLI no maneja), con una alicuota que no se puede deducir o con una tasa
 * desconocida en el detalle, no se puede armar otra igual: se devuelve el motivo para avisar y no ofrecer el total.
 */
export function copyInvoiceAmounts(invoice: IssuedVoucher, letter: VoucherKindDefinition['letter']): InvoiceCopy {
  const currencyCode = invoice.currency ?? ARCA_LOCAL_CURRENCY_CODE;
  const foreign = isForeignCurrency({ currencyCode });
  const withIva = discriminatesIva(letter);
  // Con varias alicuotas en el detalle, las suyas: neto/IVA puede parecer otra tasa (1.000 al 21% y 1.000 al 0% dan
  // 10,5%). La deduccion queda para una sola.
  const several = withIva && (invoice.ivaAliquots?.length ?? 0) > 1;
  const ivaRateAmounts = several ? copyIvaRateAmounts(invoice) : undefined;
  const ivaRate = withIva && !several ? inferIvaRate(invoice.netAmount, invoice.ivaAmount) : undefined;
  const limitation =
    (invoice.taxesAmount ?? 0) > 0
      ? 'El comprobante tiene tributos o percepciones, que ARCLI no maneja.'
      : withIva && invoice.netAmount > 0 && !ivaRate && !ivaRateAmounts
        ? 'No se pudo deducir la alícuota de la factura: tiene varias o una que no es estandar.'
        : undefined;

  return {
    currencyCode,
    exchangeRate: foreign ? invoice.exchangeRate : undefined,
    exemptAmount: withIva ? invoice.exemptAmount || undefined : undefined,
    ivaRate,
    ivaRateAmounts,
    limitation,
    untaxedAmount: withIva ? invoice.untaxedAmount || undefined : undefined,
  };
}

/** Lo que se copia de una factura emitida ademas de los importes: el receptor y el concepto. */
export interface InvoiceReceiverCopy {
  readonly concept: BillingConcept;
  /** Sin numero en consumidor final. */
  readonly documentNumber: number | undefined;
  readonly documentType: BillingDocumentType;
  /** Consumidor final ya la define; si no, ARCA no la devuelve y hay que preguntarla. */
  readonly ivaCondition: BillingIvaCondition | undefined;
}

/** El aviso cuando el comprobante tiene un tipo de documento que `copyInvoiceReceiver` no reconoce. */
const UNSUPPORTED_DOCUMENT_TYPE_NOTICE =
  'El comprobante tiene un tipo de documento que el asistente no soporta. Usá los flags del CLI.';

/**
 * El receptor y el concepto de una factura emitida, para repetirla o para una nota sobre ella. Un concepto que ARCA
 * no informa o que no se reconoce queda en servicios. `undefined` si el tipo de documento no es uno que maneja ARCLI.
 */
export function copyInvoiceReceiver(invoice: IssuedVoucher): InvoiceReceiverCopy | undefined {
  const documentType = documentTypeFromCode(invoice.documentTypeCode);

  if (!documentType) {
    return undefined;
  }

  const consumer = documentType === 'consumidor-final';

  return {
    concept: conceptFromCode(invoice.concept) ?? 'servicios',
    documentNumber: consumer ? undefined : invoice.documentNumber,
    documentType,
    ivaCondition: consumer ? 'consumidor-final' : undefined,
  };
}

/** Por que no se puede copiar el receptor de un comprobante (un tipo de documento que ARCLI no maneja), o `undefined`. */
export function unsupportedDocumentNotice(invoice: IssuedVoucher): string | undefined {
  return copyInvoiceReceiver(invoice) ? undefined : UNSUPPORTED_DOCUMENT_TYPE_NOTICE;
}

const COPIED_DOCUMENT_LABELS: Record<BillingDocumentType, string> = {
  'consumidor-final': 'a consumidor final',
  cuil: 'a un CUIL',
  cuit: 'a un CUIT',
  dni: 'a un DNI',
  pasaporte: 'a un pasaporte',
};

/**
 * Al repetir un comprobante, el aviso si su receptor ya no se admite en ese tipo: la A y la FCE solo van a un CUIT
 * (10013, 10015). Una A vieja a un DNI llegaba a la vista previa y recien ahi se rechazaba. `undefined` si se admite.
 */
export function copiedReceiverNotice(
  receiver: Pick<InvoiceReceiverCopy, 'documentType'>,
  voucherKind: VoucherKindDefinition,
): string | undefined {
  const allowed = receiverChoices(voucherKind.letter, voucherKind.isElectronicCredit).some(
    (choice) => choice.value === receiver.documentType,
  );

  return allowed
    ? undefined
    : `${formatVoucherSubject(voucherKind)} original fue ${COPIED_DOCUMENT_LABELS[receiver.documentType]}, pero ARCA solo admite un CUIT como receptor (error ${voucherKind.isElectronicCredit ? 10015 : 10013}). Ingresá el CUIT del receptor.`;
}

function exemptLabels(exemptAmount: number | undefined, untaxedAmount: number | undefined): string[] {
  if (exemptAmount && untaxedAmount) {
    return ['el importe exento', 'el no gravado'];
  }

  return exemptAmount ? ['el importe exento'] : untaxedAmount ? ['el importe no gravado'] : [];
}

/**
 * Lo que "Repetir" copia de una A, B, C, FCE o recibo, dicho al elegirlo, como en la E. El receptor que la letra no
 * admite no va (se pide el CUIT) y el monto tampoco si no se puede reproducir.
 */
export function copiedInvoiceNotice(
  invoice: CopyableInvoice,
  voucherKind: VoucherKindDefinition,
  // Corrigiendo el cliente, el receptor no va.
  { receiverCopied = true }: { readonly receiverCopied?: boolean } = {},
): string {
  const receiver = copyInvoiceReceiver(invoice);
  const { currencyCode, exemptAmount, ivaRate, ivaRateAmounts, limitation, untaxedAmount } = copyInvoiceAmounts(
    invoice,
    voucherKind.letter,
  );
  const copiesReceiver = receiverCopied && receiver && copiedReceiverNotice(receiver, voucherKind) === undefined;
  const label = receiver?.documentType === 'consumidor-final' ? 'consumidor final' : formatReceiver(invoice);
  const copied = [
    ...(copiesReceiver ? [`el receptor (${label})`] : []),
    // Uno que ARCA no informa no se copia: va en servicios.
    ...(conceptFromCode(invoice.concept) ? ['el concepto'] : []),
    'la moneda',
    ...(limitation ? [] : invoice.savedItems ? ['los ítems', 'el monto'] : ['el monto']),
    ...(ivaRate ? ['la alícuota'] : ivaRateAmounts ? ['las alícuotas'] : []),
    ...(limitation ? [] : exemptLabels(exemptAmount, untaxedAmount)),
  ];
  const renewed = isForeignCurrency({ currencyCode }) ? 'Las fechas y la cotización' : 'Las fechas';

  return `Se copian ${joinWithAnd(copied)}. ${renewed} son nuevas.`;
}

/**
 * "Repetir" con otro monto (escrito, no el del original): el exento y el no gravado del original no se copian en valores
 * absolutos; si tenia, se vuelven a preguntar con el opcional marcado (REV-70).
 */
export function asksCopiedExempt(state: {
  readonly original?: IssuedVoucher;
  readonly sameAmount?: boolean;
  readonly voucherKind?: VoucherKindDefinition;
}): boolean {
  if (state.sameAmount === true || !state.original || !state.voucherKind) {
    return false;
  }

  const copy = copyInvoiceAmounts(state.original, state.voucherKind.letter);

  return Boolean(copy.exemptAmount || copy.untaxedAmount);
}

/** El CBU con que se emitio una factura FCE (opcional 2101): "Repetir" arranca en su cuenta si esta guardada (P8). */
export function copiedInvoiceCbu(invoice: Pick<IssuedVoucher, 'optionals'> | undefined): string | undefined {
  return invoice?.optionals?.find((optional) => optional.id === FCE_OPTIONAL_IDS.cbu)?.value;
}
