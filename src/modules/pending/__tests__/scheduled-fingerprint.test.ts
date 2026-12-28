import { expect, it } from 'vitest';

import { saleFingerprint, type SaleRequest, scheduledFingerprint } from '../pending-request';

import { billingRequest, exportRequest } from './pending-store.fixtures';

/** El mismo contenido, con las claves al revés en cada nivel. */
const reversed = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(reversed)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .toReversed()
            .map(([key, inner]) => [key, reversed(inner)]),
        )
      : value;

const REQUESTS = {
  wsfe: {
    ...billingRequest(),
    Iva: [{ BaseImp: 100, Id: 5, Importe: 21 }],
    Opcionales: [{ Id: '2101', Valor: '0' }],
  },
  wsfex: exportRequest(),
} satisfies Record<string, SaleRequest>;

it.each(Object.entries(REQUESTS))('%s: la huella no depende del orden de las claves', (_name, request) => {
  const other = reversed(request) as SaleRequest;

  expect(JSON.stringify(other)).not.toBe(JSON.stringify(request));

  for (const hasPricesOfTheDay of [false, true]) {
    const options = { hasPricesOfTheDay, officialRate: true, repeats: true };

    expect(scheduledFingerprint(other, options)).toBe(scheduledFingerprint(request, options));
  }

  expect(saleFingerprint(other)).toBe(saleFingerprint(request));
});

/** Los campos de la moneda en cada servicio, en dólares. */
const IN_DOLLARS: ReadonlyArray<readonly [string, SaleRequest, SaleRequest, SaleRequest]> = [
  [
    'wsfe',
    { ...REQUESTS.wsfe, MonCotiz: 1450, MonId: 'DOL' },
    { ...REQUESTS.wsfe, MonCotiz: 1500, MonId: 'DOL' },
    { ...REQUESTS.wsfe, MonCotiz: 1450, MonId: '060' },
  ],
  [
    'wsfex',
    { ...REQUESTS.wsfex, Moneda_ctz: 1450, Moneda_Id: 'DOL' },
    { ...REQUESTS.wsfex, Moneda_ctz: 1500, Moneda_Id: 'DOL' },
    { ...REQUESTS.wsfex, Moneda_ctz: 1450, Moneda_Id: '060' },
  ],
];

it.each(IN_DOLLARS)(
  '%s: solo si va la oficial de ese día, la cotización no cambia la huella; la moneda, siempre',
  (...all) => {
    const [, request, withOtherRate, withOtherCurrency] = all;

    for (const hasPricesOfTheDay of [false, true]) {
      const of = (sale: SaleRequest, officialRate: boolean) =>
        scheduledFingerprint(sale, { hasPricesOfTheDay, officialRate, repeats: false });

      expect(of(withOtherRate, true)).toBe(of(request, true));
      expect(of(withOtherRate, false)).not.toBe(of(request, false));
      expect(of(withOtherCurrency, true)).not.toBe(of(request, true));
    }
  },
);
