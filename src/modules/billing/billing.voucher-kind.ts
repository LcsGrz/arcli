import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import {
  getVoucherKindByArcaType,
  getVoucherKindByShortcut,
  issuedVoucherKind,
  isWithheld,
} from '../catalog/voucher-kind-map';
import type { ArcliConfig } from '../config/config.schemas';

import type { BillingCommandInput } from './billing.schemas';

/** El comprobante de una entrada: el de su código, si lo trae; si no, el de siempre de su atajo. */
export function billingVoucherKind({
  shortcut,
  voucherType,
}: Pick<BillingCommandInput, 'shortcut' | 'voucherType'>): null | VoucherKindDefinition {
  return voucherType === undefined ? getVoucherKindByShortcut(shortcut) : getVoucherKindByArcaType(voucherType);
}

/** La entrada con el código que sale según `emisor.facturaA`; la que ya trae uno (un pendiente) lo conserva. */
export function withVoucherType(
  input: BillingCommandInput,
  { emisor }: Pick<ArcliConfig, 'emisor'>,
): BillingCommandInput {
  const base = input.voucherType === undefined ? getVoucherKindByShortcut(input.shortcut) : null;
  const kind = base && issuedVoucherKind(base.shortcut, emisor.facturaA);

  return kind && isWithheld(kind) ? { ...input, voucherType: kind.arcaType } : input;
}
