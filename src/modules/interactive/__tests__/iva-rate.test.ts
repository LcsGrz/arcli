import { describe, expect, it } from 'vitest';

import {
  defaultIvaRate,
  describeIvaRateAmounts,
  explicitIvaRate,
  remainingIvaRateAmount,
  totalAfterIvaRates,
  totalBeforeIvaRates,
  totalMatchingIvaRateAmounts,
} from '../iva-rate';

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

describe('totalMatchingIvaRateAmounts', () => {
  const loaded = [
    { amount: 1210, rate: '21' as const },
    { amount: 552.5, rate: '10.5' as const },
  ];

  it('is the sum of the rates when it does not match the total', () => {
    expect(totalMatchingIvaRateAmounts({ totalAmount: 2000 }, loaded)).toBe(1762.5);
  });

  it('adds the exempt and the untaxed amounts, which are not in the rates', () => {
    expect(totalMatchingIvaRateAmounts({ exemptAmount: 100, totalAmount: 5000, untaxedAmount: 50 }, loaded)).toBe(
      1912.5,
    );
  });

  it('is undefined when the sum already matches what is taxed', () => {
    expect(totalMatchingIvaRateAmounts({ totalAmount: 1762.5 }, loaded)).toBeUndefined();
    expect(totalMatchingIvaRateAmounts({ exemptAmount: 100, totalAmount: 1862.5 }, loaded)).toBeUndefined();
  });

  it('is undefined with nothing taxed, as the rule does not check it', () => {
    expect(totalMatchingIvaRateAmounts({ exemptAmount: 2000, totalAmount: 2000 }, loaded)).toBeUndefined();
  });

  it('is undefined without a total or without rates', () => {
    expect(totalMatchingIvaRateAmounts({}, loaded)).toBeUndefined();
    expect(totalMatchingIvaRateAmounts({ totalAmount: 100 }, [])).toBeUndefined();
  });

  it('adds cents exactly', () => {
    expect(
      totalMatchingIvaRateAmounts({ totalAmount: 1 }, [
        { amount: 0.1, rate: '21' },
        { amount: 0.2, rate: '10.5' },
      ]),
    ).toBe(0.3);
  });
});

describe('totalAfterIvaRates and totalBeforeIvaRates', () => {
  const update = { from: 2000, to: 1762.5 };

  it('applies the update while the flow total is still the one it replaced', () => {
    expect(totalAfterIvaRates(update, 2000)).toBe(1762.5);
    expect(totalBeforeIvaRates(update, 1762.5)).toBe(2000);
  });

  it('leaves a total that was written again alone', () => {
    expect(totalAfterIvaRates(update, 3000)).toBe(3000);
    expect(totalBeforeIvaRates(update, 3000)).toBe(3000);
  });

  it('is the total as is without an update', () => {
    expect(totalAfterIvaRates(undefined, 2000)).toBe(2000);
    expect(totalBeforeIvaRates(undefined, undefined)).toBeUndefined();
  });
});
