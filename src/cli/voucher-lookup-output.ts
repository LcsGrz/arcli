import type { FacturaA } from '../modules/catalog/voucher-values';
import {
  formatExportVoucherDetailAsText,
  formatExportVoucherListAsText,
  serializeExportVoucherDetail,
  serializeExportVoucherList,
} from '../modules/export/export.history.presenter';
import {
  formatVoucherDetailAsText,
  formatVoucherListAsText,
  savedLegend,
  serializeVoucherDetail,
  serializeVoucherList,
} from '../modules/vouchers/voucher-history.presenter';
import { originsLegend } from '../modules/vouchers/voucher-list.presenter';
import type { LookedUpVoucherDetail, LookedUpVoucherList, VoucherOrigin } from '../modules/vouchers/voucher-lookup';

/*
 * LIBRO-1 PR 3a (diseño 2.5): lo de `consultar` y `ultimos` con de dónde salió cada comprobante. El JSON es el de
 * siempre más `origen` y, si es local, `guardadoEl`; en texto, una leyenda debajo del panel.
 */

/** `origen` y, si salió de la base, `guardadoEl` (ISO UTC). */
export function serializeOrigin(origin: VoucherOrigin | undefined): Record<string, unknown> {
  return origin?.kind === 'local' ? { origen: 'local', guardadoEl: origin.savedAt } : { origen: 'arca' };
}

export function serializeLookedUpDetail(lookup: LookedUpVoucherDetail): Record<string, unknown> {
  const detail = lookup.service === 'wsfex' ? serializeExportVoucherDetail(lookup) : serializeVoucherDetail(lookup);

  return { ...detail, ...serializeOrigin(lookup.origin) };
}

export function serializeLookedUpList(lookup: LookedUpVoucherList): Record<string, unknown> {
  const list = lookup.service === 'wsfex' ? serializeExportVoucherList(lookup) : serializeVoucherList(lookup);

  return {
    ...list,
    comprobantes: list.comprobantes.map((row, index) => ({ ...row, ...serializeOrigin(lookup.origins[index]) })),
  };
}

/**
 * El detalle y, si salió de la base, "Guardado en esta computadora el DD/MM/AAAA" centrado debajo del ticket. En la E,
 * `countryName` nombra el país de destino (`readExportCountryNames`).
 */
export function formatLookedUpDetailAsText(
  lookup: LookedUpVoucherDetail,
  { countryName }: { readonly countryName?: string } = {},
): string {
  const legend = savedLegend(lookup.origin);

  return lookup.service === 'wsfex'
    ? formatExportVoucherDetailAsText(lookup, { countryName, legend })
    : formatVoucherDetailAsText(lookup, { legend });
}

/** El listado y, si se trajo algo de ARCA y quedó guardado, cuántos debajo. */
export function formatLookedUpListAsText(lookup: LookedUpVoucherList, facturaA?: FacturaA): string {
  const options = { legend: originsLegend(lookup.savedFromArca) };

  return lookup.service === 'wsfex'
    ? formatExportVoucherListAsText(lookup, options)
    : formatVoucherListAsText(lookup, { ...options, facturaA });
}
