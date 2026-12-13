import { describe, expect, it } from 'vitest';

import { defaultIvaRate, describeIvaRateAmounts, explicitIvaRate, remainingIvaRateAmount } from '../iva-rate';

describe('defaultIvaRate', () => {
  it('prefers the rate deduced from the original voucher', () => {
    expect(defaultIvaRate({ alicuotaPorDefecto: '10.5' }, '27')).toBe('27');
  });

  it('falls back to the configured rate, then to 21%', () => {
    expect(defaultIvaRate({ alicuotaPorDefecto: '10.5' })).toBe('10.5');
    expect(defaultIvaRate({})).toBe('21');
  });
});

describe('explicitIvaRate', () => {
  it('omits 21% when there is no configured rate, as the CLI default', () => {
    expect(explicitIvaRate('21', {})).toBeUndefined();
  });

  it('keeps 21% when the config has another rate, so the equivalent command does not take it', () => {
    expect(explicitIvaRate('21', { alicuotaPorDefecto: '10.5' })).toBe('21');
  });

  it('keeps any other rate', () => {
    expect(explicitIvaRate('10.5', {})).toBe('10.5');
    expect(explicitIvaRate(undefined, {})).toBeUndefined();
  });
});

describe('describeIvaRateAmounts', () => {
  it('names each amount with its rate, in the voucher currency', () => {
    const rates = [
      { amount: 1210, rate: '21' as const },
      { amount: 552.5, rate: '10.5' as const },
      { amount: 127, rate: '27' as const },
    ];

    expect(describeIvaRateAmounts(rates)).toBe('$ 1.210 al 21%, $ 552,50 al 10,5% y $ 127 al 27%');
    expect(describeIvaRateAmounts(rates.slice(0, 1), 'USD')).toBe('1.210 USD al 21%');
  });
});

describe('remainingIvaRateAmount', () => {
  it('is what is taxed of the total minus what is loaded', () => {
    expect(remainingIvaRateAmount({ exemptAmount: 100, totalAmount: 2000 }, [{ amount: 1210 }])).toBe(690);
    expect(remainingIvaRateAmount({ totalAmount: 1762.5 }, [{ amount: 1210 }, { amount: 552.5 }])).toBeUndefined();
    expect(remainingIvaRateAmount({ totalAmount: 1000 }, [{ amount: 1210 }])).toBeUndefined();
    expect(remainingIvaRateAmount({}, [])).toBeUndefined();
  });
});
