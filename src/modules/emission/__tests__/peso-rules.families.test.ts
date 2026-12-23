import { describe, expect, it } from 'vitest';

import { InputValidationError } from '../../../lib/errors/app-error';
import { resolveBillingCurrencyFields } from '../../billing/billing.currency';
import { resolveExportCurrency } from '../../export/export.currency';

/** Las reglas del peso, con la misma tabla en las dos familias. */

interface Written {
  readonly currencyCode: string;
  readonly exchangeRate?: number;
  readonly sameCurrency?: boolean;
}

const billing = ({ sameCurrency = false, ...input }: Written) => {
  const { MonCotiz, MonId, ...rest } = resolveBillingCurrencyFields({ ...input, sameCurrency });

  return { ...rest, code: MonId, rate: MonCotiz };
};
const exportE = (input: Written) => {
  const { Moneda_ctz, Moneda_Id, ...rest } = resolveExportCurrency(input).fields;

  return { ...rest, code: Moneda_Id, rate: Moneda_ctz };
};

const ONLY_FOREIGN = '`--misma-moneda` solo aplica a comprobantes en moneda extranjera.';
const RATE_IS_ONE = 'En pesos la cotización tiene que ser 1. Sacá `--cotizacion-moneda` o usá `--cm 1`.';

describe.each([
  ['A, B y C', billing],
  ['E', exportE],
])('las reglas del peso en %s', (_family, fieldsOf) => {
  // CanMisMonExt no va en pesos: 10241 en WSFEv1, 1605 en WSFEX.
  it.each<Written>([
    { currencyCode: 'ARS' },
    { currencyCode: 'PES' },
    { currencyCode: ' ars ' },
    { currencyCode: 'ARS', exchangeRate: 1 },
    { currencyCode: 'ARS', sameCurrency: false },
  ])('%o: cotización 1 y sin CanMisMonExt', (input) => {
    expect(fieldsOf(input)).toStrictEqual({ code: 'PES', rate: 1 });
  });

  it.each<[string, Written, string]>([
    ['misma moneda', { currencyCode: 'ARS', sameCurrency: true }, ONLY_FOREIGN],
    ['misma moneda y otra cotización', { currencyCode: 'PES', exchangeRate: 2, sameCurrency: true }, ONLY_FOREIGN],
    ['otra cotización', { currencyCode: 'ARS', exchangeRate: 1400 }, RATE_IS_ONE],
    ['cotización 0', { currencyCode: 'PES', exchangeRate: 0 }, RATE_IS_ONE],
  ])('%s: error de entrada', (_case, input, message) => {
    expect(() => fieldsOf(input)).toThrow(InputValidationError);
    expect(() => fieldsOf(input)).toThrow(new InputValidationError(message));
  });

  it('en moneda extranjera la misma moneda sí va', () => {
    expect(fieldsOf({ currencyCode: 'USD', exchangeRate: 1400, sameCurrency: true })).toStrictEqual({
      CanMisMonExt: 'S',
      code: 'DOL',
      rate: 1400,
    });
  });
});
