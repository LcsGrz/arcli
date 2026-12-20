import { describe, expect, it } from 'vitest';

import {
  defaultIvaRate,
  describeIvaRateAmounts,
  explicitIvaRate,
  remainingIvaRateAmount,
  totalMatchingIvaRateAmounts,
  totalProposal,
  type TotalProposalSource,
} from '../iva-rate';
import { AMOUNT_CURRENCY_FIELD } from '../steps/amount';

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

describe('totalProposal', () => {
  interface State {
    readonly exempt?: number;
    readonly mark?: number;
    readonly total: number;
  }

  const rates = [
    { amount: 1210, rate: '21' as const },
    { amount: 552.5, rate: '10.5' as const },
  ];
  const source =
    (validate: TotalProposalSource['validate'] = () => true) =>
    (state: State): TotalProposalSource => ({
      currency: undefined,
      input: { exemptAmount: state.exempt, ivaRateAmounts: rates, totalAmount: state.total },
      mark: state.mark,
      validate,
    });
  const rules = () => ({ field: 'totalAmount', message: 'regla' });

  it('propone la suma con el exento y nombra solo lo que hay', () => {
    const finalize = totalProposal(source(), () => undefined);

    expect(finalize({ exempt: 100, mark: 1, total: 2000 })).toEqual({
      field: 'totalAmount',
      message: 'Usá $ 1.862,50 como monto total: cierra con las alícuotas y el exento.',
      propose: { totalAmount: 1862.5 },
    });
    expect(totalProposal(source(), () => undefined)({ mark: 1, total: 2000 })).toMatchObject({
      message: 'Usá $ 1.762,50 como monto total: cierra con las alícuotas.',
    });
  });

  it('cada marca se atiende una sola vez: con la misma, corren las reglas', () => {
    const finalize = totalProposal(source(), rules);

    expect(finalize({ mark: 1, total: 2000 })).toMatchObject({ propose: { totalAmount: 1762.5 } });
    expect(finalize({ mark: 1, total: 3000 })).toEqual(rules());
    expect(finalize({ mark: 2, total: 3000 })).toMatchObject({ propose: { totalAmount: 1762.5 } });
  });

  it('sin marca, o si la suma ya cierra, corren las reglas', () => {
    expect(totalProposal(source(), rules)({ total: 2000 })).toEqual(rules());
    expect(totalProposal(source(), rules)({ mark: 1, total: 1762.5 })).toEqual(rules());
  });

  it('si el total propuesto rompe una regla del monto, no se propone y corren las reglas', () => {
    const finalize = totalProposal(
      source((total) => (total > 1800 ? 'No puede superar el tope.' : true)),
      rules,
    );

    expect(finalize({ exempt: 100, mark: 1, total: 1000 })).toEqual(rules());
  });

  it('si cambió la moneda, la propuesta va en la misma vuelta del monto, una sola vez', () => {
    const currency = { field: AMOUNT_CURRENCY_FIELD, message: 'moneda' };
    const finalize = totalProposal(source(), () => currency);

    expect(finalize({ mark: 1, total: 2000 })).toEqual({ ...currency, propose: { totalAmount: 1762.5 } });
    expect(finalize({ mark: 1, total: 2000 })).toEqual(currency);
  });
});
