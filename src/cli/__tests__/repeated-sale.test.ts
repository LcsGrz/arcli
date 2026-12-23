import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { EmissionOutcome } from '../../modules/billing/billing.batch-run';
import { isCutting } from '../interruption';
import { emitUnlessRepeated } from '../repeated-sale';

/**
 * Cuándo se vacían los pendientes viejos al emitir. Preguntar por una venta igual, en repeated-sale.command.test.ts y
 * repeated-sale.assistant.test.ts.
 */
vi.mock('../interruption', async (original) => ({
  ...(await original<typeof import('../interruption')>()),
  isCutting: vi.fn(),
}));

const cleanUp = vi.fn(async () => undefined);

const emitting = (outcome: EmissionOutcome<{ readonly dryRun: boolean }>, fails = false) =>
  emitUnlessRepeated(
    { asks: false, cleanUp, environment: 'testing', isBatch: false, writeNotices: async () => undefined },
    async ({ willAsk }) => {
      willAsk(outcome);
      expect(cleanUp, 'antes de entregar').not.toHaveBeenCalled();

      if (fails) {
        throw new Error('no se entregó');
      }
    },
  );

beforeEach(() => {
  cleanUp.mockClear();
  vi.mocked(isCutting).mockReturnValue(false);
});

describe('vaciar los pendientes viejos al emitir', () => {
  it('una vez, con lo emitido entregado', async () => {
    await emitting({ results: [{ dryRun: false }, { dryRun: false }] });

    expect(cleanUp).toHaveBeenCalledOnce();
  });

  it('con un segundo Ctrl+C no: el proceso está por cortarse', async () => {
    vi.mocked(isCutting).mockReturnValue(true);
    await emitting({ results: [{ dryRun: false }] });

    expect(cleanUp).not.toHaveBeenCalled();
  });

  it('si la emisión o la entrega fallan no: el error todavía no se dijo', async () => {
    await expect(emitting({ results: [{ dryRun: false }] }, true)).rejects.toThrow('no se entregó');

    expect(cleanUp).not.toHaveBeenCalled();
  });

  it('una vista previa no', async () => {
    await emitting({ results: [{ dryRun: true }] });

    expect(cleanUp).not.toHaveBeenCalled();
  });
});
