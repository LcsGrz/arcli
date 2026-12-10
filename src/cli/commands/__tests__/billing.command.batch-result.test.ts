import { describe, expect, it } from 'vitest';

import { stripAnsi } from '../../../ui';
import { type BatchResultItem, formatBatchResultSummary } from '../billing.command.batch-result';

const item = (index: number, flags: Partial<Pick<BatchResultItem, 'problem' | 'warning'>> = {}): BatchResultItem => ({
  index,
  panel: '',
  problem: false,
  warning: false,
  ...flags,
});

function summary(items: readonly BatchResultItem[], excluded: readonly number[] = []): string {
  return stripAnsi(formatBatchResultSummary(items, excluded))
    .replace(/[─-╿▎\s]+/g, ' ')
    .trim();
}

describe('el resumen del resultado del lote', () => {
  it('con rangos y en plural', () => {
    const text = summary(
      [item(1, { problem: true }), item(2, { problem: true }), item(3, { problem: true }), item(5, { warning: true })],
      [4, 6],
    );

    expect(text).toContain('RESULTADO DEL LOTE');
    expect(text).toContain('1 de 4 salieron bien.');
    expect(text).toContain('3 tuvieron problemas: #1 a #3.');
    expect(text).toContain('1 tiene avisos: #5.');
    expect(text).toContain('2 se sacaron del lote: #4 y #6.');
  });

  it('las líneas en 0 no salen: sin ninguno bien, no dice "0 de"', () => {
    const text = summary([item(1, { problem: true }), item(2, { problem: true, warning: true })]);

    expect(text).not.toContain('salieron bien');
    expect(text).toContain('2 tuvieron problemas: #1 y #2.');
    expect(text).toContain('1 tiene avisos: #2.');
    expect(text).not.toContain('sac');
  });
});
