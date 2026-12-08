import { discriminatesIva, getVoucherKindByArcaType } from '../billing/voucher-kind-map';
import { getExportVoucherKindByArcaType } from '../export/export.kinds';

/**
 * Lo que entra en el Libro IVA Digital de ventas (diseño del Libro IVA Digital, 3): A y B (facturas, notas, recibos y
 * FCE) y la E con sus notas. La C no: un monotributista no presenta (RG 4597, art. 2 inc. d) y un exento usa otro
 * diseño. Los códigos de WSFE y WSFEX son los mismos de la tabla de comprobantes del Libro (Tablas del Sistema).
 */
export function isVatBookVoucherType(tipo: number): boolean {
  const kind = getVoucherKindByArcaType(tipo);

  return kind ? discriminatesIva(kind.letter) : getExportVoucherKindByArcaType(tipo) !== undefined;
}

/** La E y sus notas (19, 20 y 21): van con la CUIT del país y el código de operación `X`. */
export function isExportVoucherType(tipo: number): boolean {
  return getExportVoucherKindByArcaType(tipo) !== undefined;
}

/** El atajo de `consultar` y `ultimos` (`fa`, `ncb`, `fe`); el código de ARCA si no tiene. */
export function voucherShortcut(tipo: number): string {
  return getVoucherKindByArcaType(tipo)?.shortcut ?? getExportVoucherKindByArcaType(tipo)?.shortcut ?? String(tipo);
}
