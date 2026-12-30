import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatMoneyLabel } from '../catalog/labels';
import { fromCents } from '../vouchers/voucher-record.values';
import type { VoucherDateRange } from '../vouchers/voucher-series';

export const pesos = (cents: number): string => formatMoneyLabel(fromCents(cents));

export const days = ({ desde, hasta }: VoucherDateRange): string =>
  `del ${formatArgentineDate(desde)} al ${formatArgentineDate(hasta)}`;
