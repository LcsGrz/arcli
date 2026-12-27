import { lowerFirst } from '../../lib/text/title-case';

import type { VoucherKindDefinition } from './voucher-kind.types';
import { isReceipt } from './voucher-kind-map';

/** Tambien la factura E, que no es un VoucherKindDefinition. */
export type NamedVoucher = Pick<VoucherKindDefinition, 'family'> & { readonly displayName: string };

/** El recibo es el único masculino: `el recibo C`, `la factura B`. */
function isMasculineVoucher(voucherKind: NamedVoucher): boolean {
  return isReceipt(voucherKind);
}

/** `emitirla`, `emitirlo`. */
export const voucherPronoun = (voucherKind: NamedVoucher): 'la' | 'lo' =>
  isMasculineVoucher(voucherKind) ? 'lo' : 'la';

/** Para usar dentro de una frase: `factura B`, `recibo C`. La letra del comprobante siempre va en mayuscula. */
export function formatVoucherLabel(voucherKind: NamedVoucher): string {
  return lowerFirst(voucherKind.displayName);
}

/** `la factura B`, `el recibo C`. */
export function formatVoucherWithArticle(voucherKind: NamedVoucher): string {
  return `${isMasculineVoucher(voucherKind) ? 'el' : 'la'} ${formatVoucherLabel(voucherKind)}`;
}

/** `una factura B`, `un recibo C`. */
export function formatVoucherWithIndefiniteArticle(voucherKind: NamedVoucher): string {
  return `${isMasculineVoucher(voucherKind) ? 'un' : 'una'} ${formatVoucherLabel(voucherKind)}`;
}

/** Para empezar una frase: `La factura B`, `El recibo C`. */
export function formatVoucherSubject(voucherKind: NamedVoucher): string {
  return `${isMasculineVoucher(voucherKind) ? 'El' : 'La'} ${formatVoucherLabel(voucherKind)}`;
}

/** `La factura B N° 00003-00000012 está guardada en esta computadora`, `El recibo C N° … está guardado …`. */
export function formatSavedVoucher(voucherKind: NamedVoucher, number: string): string {
  return `${formatVoucherSubject(voucherKind)} N° ${number} está ${isMasculineVoucher(voucherKind) ? 'guardado' : 'guardada'} en esta computadora`;
}

/** `facturas de crédito electrónica A`, `recibos C`, `facturas A sujetas a retención`. */
export function formatVoucherPlural(voucherKind: NamedVoucher): string {
  return formatVoucherLabel(voucherKind).replace(/^\p{L}+|\bsujet[ao]\b/gu, '$&s');
}

/** `las facturas B`, `los recibos C`. */
export function formatVouchersWithArticle(voucherKind: NamedVoucher): string {
  return `${isMasculineVoucher(voucherKind) ? 'los' : 'las'} ${formatVoucherPlural(voucherKind)}`;
}

/** `las próximas facturas B`, `los próximos recibos C`. */
export function formatNextVouchers(voucherKind: NamedVoucher): string {
  return `${isMasculineVoucher(voucherKind) ? 'los próximos' : 'las próximas'} ${formatVoucherPlural(voucherKind)}`;
}

/** `Últimas facturas B`, `Últimos recibos C`. */
export function formatLatestVouchersTitle(voucherKind: NamedVoucher): string {
  return `${isMasculineVoucher(voucherKind) ? 'Últimos' : 'Últimas'} ${formatVoucherPlural(voucherKind)}`;
}

/** `No hay facturas B emitidas`, `No hay recibos C emitidos`. */
export function formatNoVouchersEmitted(voucherKind: NamedVoucher): string {
  return `No hay ${formatVoucherPlural(voucherKind)} ${isMasculineVoucher(voucherKind) ? 'emitidos' : 'emitidas'}`;
}
