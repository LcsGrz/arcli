import { describe, expect, it, vi } from 'vitest';

import type { BillingPreviewItem } from '../../../modules/billing/billing.preview';
import type { BillingCommandInput } from '../../../modules/billing/billing.schemas';
import { BillingService } from '../../../modules/billing/billing.service';
import { systemClock } from '../../../services/time/system-clock';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { reviewBatch } from '../batch-review';
import { reviewBatchPanels } from '../prompts';

vi.mock('../prompts', () => ({ reviewBatchPanels: vi.fn(async () => [2]) }));

const RUNTIME = {
  config: { cert: {}, emisor: {}, key: {}, output: {}, puntoVentaPorDefecto: 3 },
  cuit: 20123456786,
  environment: 'testing',
  pointOfSale: 3,
} as unknown as CliArcaRuntime;

function previewOf(index: number, totalAmount: number): BillingPreviewItem {
  const input: BillingCommandInput = {
    cancellation: false,
    concept: 'servicios',
    currencyCode: 'PES',
    documentType: 'consumidor-final',
    dryRun: true,
    emit: false,
    exchangeRate: 1,
    ivaCondition: 'consumidor-final',
    sameCurrency: false,
    shortcut: 'fc',
    totalAmount,
  };

  return {
    index,
    input,
    preview: new BillingService({ clock: systemClock }).preview({ input, runtime: RUNTIME }),
    warnings: [],
  };
}

describe('reviewBatch', () => {
  it('le da a la vista el recuadro de cada vista previa, con su lugar en el archivo, y devuelve lo elegido', async () => {
    const chosen = await reviewBatch({
      environment: 'testing',
      items: [previewOf(1, 1000), previewOf(2, 2000), previewOf(3, 3000)],
      raw: false,
    });

    const [items] = vi.mocked(reviewBatchPanels).mock.lastCall ?? [];
    const panels = (items ?? []).map(({ panel }) => stripAnsi(panel).replace(/\s+/g, ' '));

    expect(chosen).toEqual([2]);
    expect(items?.map(({ index }) => index)).toEqual([1, 2, 3]);
    expect(panels.map((panel) => /FACTURA C · (\d) DE 3/.exec(panel)?.[1])).toEqual(['1', '2', '3']);
    expect(panels[1]).toContain('2.000');
  });
});
