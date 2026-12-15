import { discriminatesIva, getVoucherKindByArcaType, noteSide } from '../billing/voucher-kind-map';
import { getExportVoucherKindByArcaType } from '../export/export.kinds';
import { voucherShortcutByArcaType } from '../vouchers/voucher-fetch-command';

/**
 * Lo que entra en el Libro IVA Digital de ventas: A y B (facturas, notas, recibos y FCE) y la E con sus notas. Los
 * códigos de WSFE y WSFEX son los de la tabla de comprobantes del Libro (Tablas del Sistema, 26/02/2025). La C no: el
 * monotributista está exceptuado (RG 4597, art. 2 inc. d) y el exento usa otro diseño de registro.
 */
export function isVatBookVoucherType(tipo: number): boolean {
  const kind = getVoucherKindByArcaType(tipo);

  return kind ? discriminatesIva(kind.letter) : getExportVoucherKindByArcaType(tipo) !== undefined;
}

/** La E y sus notas (19, 20 y 21): van con la CUIT del país y el código de operación `X`. */
export function isExportVoucherType(tipo: number): boolean {
  return getExportVoucherKindByArcaType(tipo) !== undefined;
}

/**
 * Si el comprobante tiene sus listas (alícuotas, tributos) enteras. Sin indicar es "no se sabe", como lo guardado antes
 * del detalle: `consultar --arca` lo completa. La misma regla para no escribirlo y para pedir que se complete.
 */
export function lacksFullDetail(voucher: { readonly detalleCompleto?: boolean }): boolean {
  return voucher.detalleCompleto !== true;
}

/** El atajo para los comandos sugeridos (`fa`, `ncb`, `fe`); el código de ARCA si no tiene. */
export function vatBookShortcut(tipo: number): string {
  return voucherShortcutByArcaType(tipo) ?? String(tipo);
}

/** Una nota de crédito, común, FCE o E: en los totales que muestra ARCLI resta (en el archivo va en positivo). */
export function isCreditNoteType(tipo: number): boolean {
  return noteSide(vatBookVoucherKind(tipo)) === 'credito';
}

/** Qué es ese código: un comprobante de A/B/C o de la E, con su nombre; `undefined` si no es de ARCLI. */
export function vatBookVoucherKind(tipo: number) {
  return getVoucherKindByArcaType(tipo) ?? getExportVoucherKindByArcaType(tipo);
}
