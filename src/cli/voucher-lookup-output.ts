import { toArgentineCalendarDate } from '../lib/dates/arca-date';
import {
  formatExportVoucherDetailAsText,
  formatExportVoucherListAsText,
  serializeExportVoucherDetail,
  serializeExportVoucherList,
} from '../modules/export/export.history.presenter';
import {
  formatVoucherDetailAsText,
  formatVoucherListAsText,
  serializeVoucherDetail,
  serializeVoucherList,
} from '../modules/vouchers/voucher-history.presenter';
import type { LookedUpVoucherDetail, LookedUpVoucherList, VoucherOrigin } from '../modules/vouchers/voucher-lookup';
import { colorize, uiSymbol } from '../ui';

/*
 * LIBRO-1 PR 3a (diseño 2.5): lo de `consultar` y `ultimos` con de dónde salió cada comprobante. El JSON es el de
 * siempre más `origen` y, si es local, `guardadoEl`; en texto, una línea al pie.
 */

/** `origen` y, si salió de la base, `guardadoEl` (ISO UTC). */
function serializeOrigin(origin: VoucherOrigin | undefined): Record<string, unknown> {
  return origin?.kind === 'local' ? { guardadoEl: origin.savedAt, origen: 'local' } : { origen: 'arca' };
}

/** `DD/MM`, el día en Argentina. */
function formatSavedDay(savedAt: string): string {
  const { day, month } = toArgentineCalendarDate(new Date(savedAt));

  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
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

/** El detalle y, si salió de la base, "Guardado en esta computadora el DD/MM" al pie. */
export function formatLookedUpDetailAsText(lookup: LookedUpVoucherDetail): string {
  const detail =
    lookup.service === 'wsfex' ? formatExportVoucherDetailAsText(lookup) : formatVoucherDetailAsText(lookup);

  return lookup.origin.kind === 'local'
    ? `${detail}\n\n${colorize(`Guardado en esta computadora el ${formatSavedDay(lookup.origin.savedAt)}`, 'muted')}`
    : detail;
}

/** El listado y, si algo salió de la base, cuántos de cada lado debajo. Todo de ARCA es lo de siempre: sin pie. */
export function formatLookedUpListAsText(lookup: LookedUpVoucherList): string {
  const fromHere = lookup.origins.filter((origin) => origin.kind === 'local').length;
  const legend =
    fromHere > 0
      ? [`De esta computadora: ${fromHere} ${uiSymbol('separator')} de ARCA: ${lookup.origins.length - fromHere}`]
      : undefined;

  return lookup.service === 'wsfex'
    ? formatExportVoucherListAsText(lookup, { legend })
    : formatVoucherListAsText(lookup, { legend });
}
