import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { formatCuit } from '../../lib/identity/format-cuit';
import { toSingleLine } from '../../lib/text/single-line';
import { formatDateLabel, formatMoneyLabel, formatTaxIdLabel } from '../catalog/labels';
import { namedVoucherKind } from '../catalog/voucher-types';
import type { InvoicePdfData } from '../pdf/pdf.types';
import { EMPTY_PDF_TEXT } from '../pdf/pdf-data.mapper';
import { formatVoucherNumber } from '../vouchers/voucher-number';

import type { VoucherTextValues } from './voucher-text-template';

export const TESTING_PREFIX = '[PRUEBA]';
export const TESTING_NOTICE = `${TESTING_PREFIX} Comprobante de testing, sin validez fiscal.`;

/** Sin nombre, el documento con que se facturó: `CUIT 20-11111111-2`. */
function receiverLabel({ documentoNro, documentoTipo, razonSocial }: InvoicePdfData['receptor']): string {
  return razonSocial === EMPTY_PDF_TEXT ? `${documentoTipo} ${formatTaxIdLabel(documentoNro)}` : razonSocial;
}

/** El vencimiento del pago; en la E es la fecha de pago. */
export function paymentDueDate({ fechaPago, fechaVtoPago }: InvoicePdfData): string | undefined {
  return formatDateLabel(fechaVtoPago ?? fechaPago);
}

/** El valor de cada variable, con los mismos datos que el PDF. En una sola línea cada uno: un salto en un dato no arma otro encabezado ni otra fila. */
export function voucherTextValues(data: InvoicePdfData): VoucherTextValues {
  const cuit = formatCuit(data.emisor.cuit);

  return {
    cuit,
    emisor: toSingleLine(data.emisor.razonSocial) || cuit,
    fecha: formatArcaDateAsArgentineDate(data.cbteFecha),
    numero: formatVoucherNumber(data.puntoVenta, data.cbteDesde),
    receptor: toSingleLine(receiverLabel(data.receptor)),
    tipo: namedVoucherKind(data.cbteTipo).displayName,
    total: formatMoneyLabel(data.importeTotal, data.moneda),
    vencimiento: paymentDueDate(data) ?? 'sin vencimiento',
  };
}
