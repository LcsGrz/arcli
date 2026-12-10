import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildVoucherReview } from '../../../modules/billing/voucher-review';
import { visibleWidth } from '../../../ui';
import { formatVoucherReviewAsText } from '../voucher-review.output';

const REVIEW = buildVoucherReview({
  errors: [
    {
      code: 'INPUT_VALIDATION_ERROR',
      index: 10,
      message: 'La factura C requiere documento del receptor. Usá `--cuit`.',
      suggestion: null,
    },
  ],
  valid: [
    { index: 1, warnings: [] },
    { index: 2, warnings: ['La fecha del comprobante (25/11/2026) es futura.'] },
  ],
});

describe('formatVoucherReviewAsText', () => {
  const columns = Object.getOwnPropertyDescriptor(process.stdout, 'columns');

  afterEach(() => {
    vi.unstubAllEnvs();

    if (columns) {
      Object.defineProperty(process.stdout, 'columns', columns);
    }
  });

  it('a 40 columnas, sin color y en ASCII: no se pasa del ancho y se lee igual', () => {
    vi.stubEnv('NO_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', '1');
    Object.defineProperty(process.stdout, 'columns', { configurable: true, value: 40, writable: true });

    const text = formatVoucherReviewAsText(REVIEW, { batch: true, environment: 'testing' });
    const lines = text.split('\n');

    expect(lines.every((line) => visibleWidth(line) <= 40)).toBe(true);
    // Sin los símbolos Unicode: los de ASCII del resultado del lote.
    expect(text).not.toMatch(/[✕●╓║]/);
    expect(text).toContain('TESTING');

    const plain = text.replace(/[|+=\-\s]+/g, ' ');

    expect(plain).toContain('1 de 3 es válido.');
    expect(plain).toContain('1 tiene avisos: #2.');
    expect(plain).toContain('1 tiene errores: #10.');
    expect(plain).toMatch(/#2 \* Aviso La fecha del comprobante/);
    expect(plain).toMatch(/#10 x INPUT_VALIDATION_ERROR La factura C requiere documento/);
  });

  it('en producción, sin el banner de testing', () => {
    vi.stubEnv('NO_COLOR', '1');

    expect(formatVoucherReviewAsText(REVIEW, { batch: true, environment: 'produccion' })).not.toContain('TESTING');
  });
});
