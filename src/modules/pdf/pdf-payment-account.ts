import { isReceipt, noteSide } from '../catalog/voucher-kind-map';
import {
  CHOOSE_PDF_ACCOUNT,
  describeMissingPdfAccount,
  givenAccountName,
  type PdfAccount,
} from '../config/pdf-account';

import type { InvoicePdfData, PdfOutcome } from './pdf.types';

type VoucherKindLike = Parameters<typeof noteSide>[0];

/**
 * Si el PDF lleva la cuenta para cobrar: las facturas y las notas de débito. Una nota de crédito devuelve y un recibo ya
 * se cobró. Con el CBU de la FCE ya impreso, tampoco: serían dos cuentas. La E no la lleva nunca (no tiene `extras`):
 * una cuenta argentina no sirve para cobrar del exterior.
 */
function takesPaymentAccount(kind: VoucherKindLike, fce: InvoicePdfData['fce']): boolean {
  return noteSide(kind) !== 'credito' && !isReceipt(kind) && fce?.cbu === undefined;
}

/** La cuenta con la forma del PDF, si va en ese comprobante. */
export function paymentAccountData(
  kind: VoucherKindLike,
  fce: InvoicePdfData['fce'],
  chosen: PdfAccount | undefined,
): Pick<InvoicePdfData, 'cuentaPago'> {
  const account = chosen?.account;

  return account && takesPaymentAccount(kind, fce)
    ? { cuentaPago: { alias: account.alias, cbu: account.cbu, nombre: givenAccountName(account) } }
    : {};
}

/** La cuenta elegida que tendría que ir en ese comprobante y ya no está guardada. */
export function missingPaymentAccount(
  kind: VoucherKindLike,
  fce: InvoicePdfData['fce'],
  chosen: PdfAccount | undefined,
): string | undefined {
  return takesPaymentAccount(kind, fce) ? chosen?.missing : undefined;
}

/** El aviso de un PDF que salió sin la cuenta elegida. */
export function missingAccountNotices(outcome: PdfOutcome | undefined): string[] {
  return outcome && 'path' in outcome && outcome.missingAccount !== undefined
    ? [
        `${describeMissingPdfAccount(outcome.missingAccount)}: el PDF salió sin cuenta para pagar. ${CHOOSE_PDF_ACCOUNT}`,
      ]
    : [];
}
