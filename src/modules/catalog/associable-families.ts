import type { VoucherFamily } from './voucher-kind.types';

/** NC y ND A, B y C asocian facturas, recibos y otras notas de la misma letra (regla 10040, WSFEv1 v4.7). */
const COMMON_NOTE_ASSOCIABLE_FAMILIES: readonly VoucherFamily[] = ['factura', 'nota-credito', 'nota-debito', 'recibo'];

/**
 * Lo que puede asociar una nota segun su familia y si es de anulacion. Una nota FCE sin anulacion solo asocia la
 * factura FCE (10156, 10157); con anulacion, la NC asocia la factura o una ND FCE y la ND solo una NC FCE (10183,
 * WSFEv1 v4.7). La 10186, la 10187 y la 10193 (A, B y C) dicen lo mismo en su segunda oracion, pero la primera habla
 * de asociar "un comprobante de credito": el texto es ambiguo y la fuente es la 10183. En A, B y C la anulacion no
 * cambia nada.
 */
export function listAssociableFamilies(noteFamily: VoucherFamily, cancellation: boolean): readonly VoucherFamily[] {
  switch (noteFamily) {
    case 'nota-credito':
    case 'nota-debito':
      return COMMON_NOTE_ASSOCIABLE_FAMILIES;
    case 'nota-credito-electronica':
      return cancellation
        ? ['factura-credito-electronica', 'nota-debito-electronica']
        : ['factura-credito-electronica'];
    case 'nota-debito-electronica':
      return cancellation ? ['nota-credito-electronica'] : ['factura-credito-electronica'];
    case 'factura':
    case 'factura-credito-electronica':
    case 'recibo':
      return [];
  }
}
