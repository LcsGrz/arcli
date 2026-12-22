import { describe, expect, it, vi } from 'vitest';

import type { BillingPreviewItem } from '../../../modules/billing/billing.preview';
import type { BillingCommandInput } from '../../../modules/billing/billing.schemas';
import { BillingService } from '../../../modules/billing/billing.service';
import { systemClock } from '../../../services/time/system-clock';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { reviewBatch, reviewBatchResult } from '../batch-review';
import { reviewBatchPanels, showBatchResultPanels } from '../prompts';

vi.mock('../prompts', () => ({
  reviewBatchPanels: vi.fn(async () => [2]),
  showBatchResultPanels: vi.fn(async () => undefined),
}));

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

  it('el pie de cada recuadro dice "SE EMITIRÁ" y, el del sacado, "NO SE EMITIRÁ": no "SIN EMITIR"', async () => {
    await reviewBatch({ environment: 'produccion', items: [previewOf(1, 1000), previewOf(2, 2000)], raw: false });

    const [items] = vi.mocked(reviewBatchPanels).mock.lastCall ?? [];
    const text = (panel = '') => stripAnsi(panel).replace(/\s+/g, ' ');

    expect(items?.map(({ panel }) => text(panel))).toEqual([
      expect.stringMatching(/ SE EMITIRÁ /),
      expect.stringMatching(/ SE EMITIRÁ /),
    ]);
    expect(items?.map(({ skippedPanel }) => text(skippedPanel))).toEqual([
      expect.stringContaining('NO SE EMITIRÁ'),
      expect.stringContaining('NO SE EMITIRÁ'),
    ]);
    expect(items?.map(({ panel, skippedPanel }) => text(`${panel}${skippedPanel}`))).not.toContainEqual(
      expect.stringContaining('SIN EMITIR'),
    );
    expect(text(items?.[0]?.panel)).not.toContain('NO SE EMITIRÁ');
  });

  /** Lo que la vista muestra: lo escrito antes de abrirla y lo que se le pasa (los recuadros y lo que vaya arriba). */
  async function shownBy(environment: 'produccion' | 'testing') {
    // Lo escrito se guarda aparte: `mockRestore` borra las llamadas.
    const chunks: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      chunks.push(String(chunk));

      return true;
    });

    try {
      await reviewBatch({
        environment,
        items: [previewOf(1, 1000), previewOf(2, 2000), previewOf(3, 3000)],
        raw: false,
      });
    } finally {
      write.mockRestore();
    }

    const [items] = vi.mocked(reviewBatchPanels).mock.lastCall ?? [];
    const written = chunks.join('');

    return {
      all: stripAnsi(`${written}\n${JSON.stringify(vi.mocked(reviewBatchPanels).mock.lastCall)}`),
      panels: (items ?? []).map(({ panel }) => stripAnsi(panel)),
    };
  }

  const BANNER = /Estás en TESTING/g;

  it('en testing, el banner va una sola vez arriba de la vista, no dentro de cada recuadro', async () => {
    const { all, panels } = await shownBy('testing');

    expect(panels.filter((panel) => panel.includes('Estás en TESTING'))).toEqual([]);
    expect(all.match(BANNER)).toHaveLength(1);
  });

  it('en producción, sin banner de testing', async () => {
    const { all } = await shownBy('produccion');

    expect(all).not.toMatch(BANNER);
  });
});

describe('reviewBatchResult', () => {
  const ITEMS = [{ index: 1, panel: 'uno', problem: false }];

  it('le pasa a la vista los recuadros del resultado', async () => {
    await reviewBatchResult({ items: ITEMS, summary: 'resumen' });

    expect(showBatchResultPanels).toHaveBeenLastCalledWith(ITEMS, expect.any(Function));
  });

  it('Ctrl+C en la vista solo la cierra: lo emitido ya está en ARCA', async () => {
    vi.mocked(showBatchResultPanels).mockRejectedValueOnce(
      Object.assign(new Error('Ctrl+C'), { name: 'ExitPromptError' }),
    );

    await expect(reviewBatchResult({ items: ITEMS, summary: 'resumen' })).resolves.toBeUndefined();
  });

  it('cualquier otro error sube, para que quien la abrió informe lo emitido', async () => {
    vi.mocked(showBatchResultPanels).mockRejectedValueOnce(new Error('la terminal se cerró'));

    await expect(reviewBatchResult({ items: ITEMS, summary: 'resumen' })).rejects.toThrow('la terminal se cerró');
  });
});
