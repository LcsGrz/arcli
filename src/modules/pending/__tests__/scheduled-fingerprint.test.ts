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
    const options = { hasPricesOfTheDay, repeats: true };

    expect(scheduledFingerprint(other, options)).toBe(scheduledFingerprint(request, options));
  }

  expect(saleFingerprint(other)).toBe(saleFingerprint(request));
});
