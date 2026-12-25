import { isOtherArcaCreditNote, otherArcaVoucherName } from './arca-voucher-types';
import { getExportVoucherKindByArcaType } from './export-kinds';
import { getVoucherKindByArcaType, noteSide } from './voucher-kind-map';
import { formatVoucherLabel, formatVoucherPlural } from './voucher-names';

/*
 * Qué es un comprobante guardado, por su código de ARCA, sea de A, B y C (WSFEv1) o de la E (WSFEX).
 */

/** `CbteTipo`: 3 dígitos (WSCDC v0.4 §2.2.2); la lista la da `ComprobantesTipoConsultar` (error 4). */
export const MAX_VOUCHER_TYPE = 999;

/**
 * El código de ARCA escrito (`51`, `051`): de 1 a 999. `undefined` si no es un código; el texto del error lo pone
 * quien pregunta (el tipo de los flags acepta también el atajo; la pregunta "Otro, por código", solo el código).
 */
export function parseVoucherTypeCode(raw: string): number | undefined {
  const value = raw.trim();
  const code = Number(value);

  return /^\d+$/.test(value) && code >= 1 && code <= MAX_VOUCHER_TYPE ? code : undefined;
}

/** Un comprobante de A/B/C o de la E, con su nombre; `undefined` si no es de ARCLI. */
export function voucherKindOfType(tipo: number) {
  return getVoucherKindByArcaType(tipo) ?? getExportVoucherKindByArcaType(tipo);
}

/** Con qué nombrar uno emitido aunque ARCLI no lo maneje: `Comprobante 51`. */
export function namedVoucherKind(tipo: number) {
  return voucherKindOfType(tipo) ?? { displayName: `Comprobante ${tipo}`, family: 'factura' as const };
}

/** Si está en la tabla de comprobantes de ARCA, lo emita ARCLI o no. */
export function isArcaVoucherType(tipo: number): boolean {
  return voucherKindOfType(tipo) !== undefined || otherArcaVoucherName(tipo) !== undefined;
}

/** El nombre en la tabla de ARCA: `Factura A`, `Tique factura A`. Uno que no está, `Comprobante 999`. */
export function arcaVoucherName(tipo: number): string {
  return otherArcaVoucherName(tipo) ?? namedVoucherKind(tipo).displayName;
}

/** La E y sus notas (19, 20 y 21). */
export function isExportVoucherType(tipo: number): boolean {
  return getExportVoucherKindByArcaType(tipo) !== undefined;
}

/** Una nota de crédito, también de las que ARCLI no emite: en los totales que muestra ARCLI resta. */
export function isCreditNoteType(tipo: number): boolean {
  return noteSide(voucherKindOfType(tipo)) === 'credito' || isOtherArcaCreditNote(tipo);
}

/** `factura A 125 del pv 3`, o `facturas A 102 a 104 del pv 3` si son varios. */
export function voucherRangeLabel(tipo: number, puntoVenta: number, desde: number, hasta = desde): string {
  const kind = namedVoucherKind(tipo);

  return desde === hasta
    ? `${formatVoucherLabel(kind)} ${desde} del pv ${puntoVenta}`
    : `${formatVoucherPlural(kind)} ${desde} a ${hasta} del pv ${puntoVenta}`;
}
