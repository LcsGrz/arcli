import { getVoucherKindByArcaType, noteSide } from '../billing/voucher-kind-map';
import { formatVoucherLabel, formatVoucherPlural } from '../billing/voucher-names';
import { getExportVoucherKindByArcaType } from '../export/export.kinds';

/*
 * Qué es un comprobante guardado, por su código de ARCA, sea de A, B y C (WSFEv1) o de la E (WSFEX).
 */

/** Un comprobante de A/B/C o de la E, con su nombre; `undefined` si no es de ARCLI. */
export function voucherKindOfType(tipo: number) {
  return getVoucherKindByArcaType(tipo) ?? getExportVoucherKindByArcaType(tipo);
}

/** Con qué nombrarlo aunque ARCLI no lo emita: `Comprobante 51`. */
export function namedVoucherKind(tipo: number) {
  return voucherKindOfType(tipo) ?? { displayName: `Comprobante ${tipo}`, family: 'factura' as const };
}

/** La E y sus notas (19, 20 y 21). */
export function isExportVoucherType(tipo: number): boolean {
  return getExportVoucherKindByArcaType(tipo) !== undefined;
}

/** Una nota de crédito, común, FCE o E: en los totales que muestra ARCLI resta. */
export function isCreditNoteType(tipo: number): boolean {
  return noteSide(voucherKindOfType(tipo)) === 'credito';
}

/** `factura A 125 del pv 3`, o `facturas A 102 a 104 del pv 3` si son varios. */
export function voucherRangeLabel(tipo: number, puntoVenta: number, desde: number, hasta = desde): string {
  const kind = namedVoucherKind(tipo);

  return desde === hasta
    ? `${formatVoucherLabel(kind)} ${desde} del pv ${puntoVenta}`
    : `${formatVoucherPlural(kind)} ${desde} a ${hasta} del pv ${puntoVenta}`;
}
