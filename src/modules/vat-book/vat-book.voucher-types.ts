import { discriminatesIva, getVoucherKindByArcaType } from '../billing/voucher-kind-map';
import { isExportVoucherType } from '../vouchers/voucher-types';

/**
 * Lo que entra en el Libro IVA Digital de ventas: A y B (facturas, notas, recibos y FCE) y la E con sus notas. Los
 * códigos de WSFE y WSFEX son los de la tabla de comprobantes del Libro (Tablas del Sistema, 26/02/2025). La C no: el
 * monotributista está exceptuado (RG 4597, art. 2 inc. d) y el exento usa otro diseño de registro.
 */
export function isVatBookVoucherType(tipo: number): boolean {
  const kind = getVoucherKindByArcaType(tipo);

  return kind ? discriminatesIva(kind.letter) : isExportVoucherType(tipo);
}

/**
 * Si el comprobante tiene sus listas (alícuotas, tributos) enteras. Sin indicar es "no se sabe", como lo guardado antes
 * del detalle: `consultar --arca` lo completa. La misma regla para no escribirlo y para pedir que se complete.
 */
export function lacksFullDetail(voucher: { readonly detalleCompleto?: boolean }): boolean {
  return voucher.detalleCompleto !== true;
}
