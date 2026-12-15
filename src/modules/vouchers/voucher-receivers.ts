import { documentTypeCode } from '../billing/arca-codes';

import type { ReceiverVoucher } from './voucher-record-store';

/*
 * Las reglas de los receptores de lo guardado ("Agregar desde tus comprobantes"), en una sola fuente: las usan el caso
 * de uso (client-from-vouchers.ts), el adaptador SQLite (voucher-record-receivers.ts, que las escribe en SQL) y la base
 * en memoria de los tests. Que el SQL las cumpla lo controla el test de paridad de la base en memoria.
 */

/** Los tipos de documento que acepta la base de clientes: CUIT, CUIL y DNI. Otro (CDI, pasaporte, 99) no es un receptor. */
export const RECEIVER_DOCUMENT_TYPES: readonly number[] = [
  documentTypeCode('cuit'),
  documentTypeCode('cuil'),
  documentTypeCode('dni'),
];

/** El más nuevo primero, como `findByReceiver`: por fecha, número, punto de venta y tipo. */
export function newestVoucherFirst(
  a: Pick<ReceiverVoucher, 'fecha' | 'numero' | 'puntoVenta' | 'tipo'>,
  b: Pick<ReceiverVoucher, 'fecha' | 'numero' | 'puntoVenta' | 'tipo'>,
): number {
  return b.fecha.localeCompare(a.fecha) || b.numero - a.numero || b.puntoVenta - a.puntoVenta || b.tipo - a.tipo;
}
