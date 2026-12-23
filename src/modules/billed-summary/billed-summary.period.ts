import type { VoucherDateRange } from '../vouchers/voucher-series';

import type { SummaryPeriod } from './billed-summary.types';

const pending = (): never => {
  throw new Error('Sin implementar.');
};

export const summaryPeriod = (_now: Date, _anterior: boolean): SummaryPeriod => pending();
export const lastTwelveMonths = (_now: Date): VoucherDateRange => pending();
export const isRecategorizationMonth = (_now: Date): boolean => pending();
