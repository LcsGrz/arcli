/** Un comprobante del período en pesos, con el signo con que suma. */
export interface MeasuredVoucher {
  readonly cents: number;
  /** `YYYY-MM-DD`. */
  readonly fecha: string;
}

export const sumCents = (vouchers: ReadonlyArray<Pick<MeasuredVoucher, 'cents'>>): number =>
  vouchers.reduce((sum, { cents }) => sum + cents, 0);
