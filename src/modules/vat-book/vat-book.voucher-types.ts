import { discriminatesIva, getVoucherKindByArcaType } from '../billing/voucher-kind-map';
import { fileAmountsAddUp } from '../vouchers/voucher-import.amounts';
import type { VoucherRecord } from '../vouchers/voucher-record-store';
import { isExportVoucherType } from '../vouchers/voucher-types';

/** Lo que decide si hace falta el detalle de ARCA. */
export type VoucherDetail = Parameters<typeof fileAmountsAddUp>[0] &
  Partial<Pick<VoucherRecord, 'detalleCompleto' | 'fuente'>>;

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
 * Si al comprobante le falta el detalle para entrar en el libro. Sin indicar si sus listas (alícuotas, tributos) están
 * enteras es "no se sabe", como lo guardado antes del detalle: `consultar --arca` lo completa. Uno importado del archivo
 * de ARCA no lo necesita si sus importes cierran. La misma regla para no escribirlo y para pedir que se complete.
 */
export function lacksFullDetail(voucher: VoucherDetail): boolean {
  return voucher.detalleCompleto !== true && !(voucher.fuente === 'importado' && fileAmountsAddUp(voucher));
}
