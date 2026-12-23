import type { Taxpayer } from '../padron/padron';

import type { BilledSummary, BilledSummaryInput, MonotributoStatus } from './billed-summary.types';

export const buildBilledSummary = async (_input: BilledSummaryInput): Promise<BilledSummary> => {
  throw new Error('Sin implementar.');
};

export const monotributoStatusOf = (_taxpayer: Taxpayer | null): MonotributoStatus => {
  throw new Error('Sin implementar.');
};
