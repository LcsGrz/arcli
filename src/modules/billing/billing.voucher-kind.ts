import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import {
  getVoucherKindByArcaType,
  getVoucherKindByShortcut,
  isNote,
  issuedVoucherKind,
  isWithheld,
  likeWithheld,
} from '../catalog/voucher-kind-map';
import type { ArcliConfig } from '../config/config.schemas';

import type { BillingCommandInput } from './billing.schemas';

/**
 * El comprobante de una entrada: el de su código, si lo trae; si no, el de siempre de su atajo. Una nota sobre un
 * comprobante sigue a su asociado, tenga lo que tenga `emisor.facturaA`: ARCA solo admite la 3 y la 2 sobre 1 a 5, y la 53
 * y la 52 sobre 51 a 54 ("Campo CbtesAsoc con tipo invalido", visto en testing el 25/12/2026).
 */
export function billingVoucherKind({
  associatedVoucher,
  shortcut,
  voucherType,
}: Pick<BillingCommandInput, 'associatedVoucher' | 'shortcut' | 'voucherType'>): null | VoucherKindDefinition {
  const kind = voucherType === undefined ? getVoucherKindByShortcut(shortcut) : getVoucherKindByArcaType(voucherType);

  return kind && isNote(kind) && associatedVoucher
    ? likeWithheld(kind, getVoucherKindByArcaType(associatedVoucher.tipo ?? 0))
    : kind;
}

/**
 * La entrada con el código que sale según `emisor.facturaA`: factura, recibo y nota por período. La que ya trae uno (un
 * pendiente) lo conserva.
 */
export function withVoucherType(
  input: BillingCommandInput,
  { emisor }: Pick<ArcliConfig, 'emisor'>,
): BillingCommandInput {
  const base = input.voucherType === undefined ? getVoucherKindByShortcut(input.shortcut) : null;
  const kind = base && issuedVoucherKind(base.shortcut, emisor.facturaA);

  return kind && isWithheld(kind) ? { ...input, voucherType: kind.arcaType } : input;
}
