import Big from 'big.js';

import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

/** Un comprobante del período en pesos, con el signo con que suma. */
export interface MeasuredVoucher {
  readonly cents: number;
  /** `YYYY-MM-DD`. */
  readonly fecha: string;
}

/** Uno guardado, con lo que suma. */
export interface MeasuredRecord extends MeasuredVoucher {
  readonly record: StoredVoucherRecord;
}

export const sumCents = (vouchers: ReadonlyArray<Pick<MeasuredVoucher, 'cents'>>): number =>
  vouchers.reduce((sum, { cents }) => sum + cents, 0);

/** Qué porcentaje de `whole` es, con 2 decimales y sin redondear para arriba: 100 solo si llegó. */
export const percentageOf = (cents: number, whole: number): number =>
  new Big(cents).times(100).div(whole).round(2, Big.roundDown).toNumber();
