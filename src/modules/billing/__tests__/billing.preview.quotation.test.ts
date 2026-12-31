import { describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import type { BatchPlan } from '../billing.batch-run';
import { type BillingPreviewGateways, previewBilling, reviewBilling } from '../billing.preview';
import { type BillingCommandInput, billingCommandSchema } from '../billing.schemas';

/** Un lote en moneda extranjera consulta la cotizacion oficial una vez por moneda (y fecha), no una por comprobante. */

const runtime = {
  config: { emisor: {}, verificarFce: false },
  cuit: 20111111112,
  environment: 'testing' as const,
  pointOfSale: 3,
};
const clock = { now: () => new Date('2026-11-18T15:00:00.000Z') };

function input(overrides: Partial<BillingCommandInput> = {}): BillingCommandInput {
  return billingCommandSchema.parse({
    concept: 'servicios',
    documentType: 'consumidor-final',
    emit: true,
    ivaCondition: 'consumidor-final',
    shortcut: 'fc',
    totalAmount: 1000,
    ...overrides,
  });
}

const dollars = (overrides: Partial<BillingCommandInput> = {}) =>
  input({ currencyCode: 'USD', exchangeRate: undefined, ...overrides });

function planOf(
  inputs: readonly BillingCommandInput[],
): BatchPlan & { readonly inputs: readonly BillingCommandInput[] } {
  return {
    inputIndexes: inputs.map((_input, position) => position + 1),
    inputs,
    invalidItems: [],
    isBatch: inputs.length > 1,
    total: inputs.length,
  };
}

function gatewaysWith(getQuotation: BillingPreviewGateways['billing']['getQuotation']): BillingPreviewGateways {
  return {
    billing: { getQuotation },
    fce: { getObligation: vi.fn() } as never,
    fceRegistry: { getVoucherState: vi.fn() },
    history: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    padron: { getTaxpayer: vi.fn(async () => null) },
  };
}

const rateFor = (currencyCode: string) => (currencyCode === 'DOL' ? 1000 : 1100);

describe('previewBilling: la cotizacion oficial en un lote', () => {
  it('N comprobantes en la misma moneda la consultan una vez, y cada moneda la suya', async () => {
    const getQuotation = vi.fn(async (currencyCode: string) => rateFor(currencyCode));
    const entries = [
      dollars(),
      dollars(),
      dollars(),
      dollars({ currencyCode: 'EUR' }),
      dollars({ currencyCode: 'EUR' }),
    ];

    const items = await previewBilling({ clock, gateways: gatewaysWith(getQuotation), plan: planOf(entries), runtime });

    expect(getQuotation.mock.calls).toEqual([['DOL'], ['060']]);
    expect(items.map(({ input: { exchangeRate } }) => exchangeRate)).toEqual([1000, 1000, 1000, 1100, 1100]);
  });

  it('la que compara una cotizacion escrita (10119) usa la misma consulta que la que la completa', async () => {
    const getQuotation = vi.fn(async (currencyCode: string) => rateFor(currencyCode));
    const entries = [dollars({ exchangeRate: 1010 }), dollars(), dollars({ exchangeRate: 990 })];

    await previewBilling({ clock, gateways: gatewaysWith(getQuotation), plan: planOf(entries), runtime });

    expect(getQuotation).toHaveBeenCalledTimes(1);
  });

  it('con --misma-moneda, una consulta por fecha (10038)', async () => {
    const getQuotation = vi.fn(async () => 1000);
    const entries = [
      dollars({ billingDate: '10/11/2026', sameCurrency: true }),
      dollars({ billingDate: '10/11/2026', sameCurrency: true }),
      dollars({ billingDate: '12/11/2026', sameCurrency: true }),
    ];

    await previewBilling({ clock, gateways: gatewaysWith(getQuotation), plan: planOf(entries), runtime });

    expect(getQuotation.mock.calls).toEqual([
      ['DOL', '20261109'],
      ['DOL', '20261111'],
    ]);
  });

  it('una consulta que falla no se guarda: el comprobante siguiente vuelve a consultar', async () => {
    const getQuotation = vi
      .fn<(currencyCode: string) => Promise<number>>()
      .mockRejectedValueOnce(
        new AppError('ARCA no devolvió una cotización válida para DOL.', { code: 'ARCA_QUOTATION_ERROR' }),
      )
      .mockResolvedValue(1000);

    const review = await reviewBilling({
      clock,
      gateways: gatewaysWith(getQuotation),
      plan: planOf([dollars(), dollars(), dollars()]),
      runtime,
    });

    expect(getQuotation).toHaveBeenCalledTimes(2);
    expect(review.errors.map(({ index }) => index)).toEqual([1]);
    expect(review.items.map(({ index }) => index)).toEqual([2, 3]);
  });

  it('no se guarda entre una vista previa y otra', async () => {
    const getQuotation = vi.fn(async () => 1000);
    const gateways = gatewaysWith(getQuotation);

    await previewBilling({ clock, gateways, plan: planOf([dollars()]), runtime });
    await previewBilling({ clock, gateways, plan: planOf([dollars()]), runtime });

    expect(getQuotation).toHaveBeenCalledTimes(2);
  });
});
