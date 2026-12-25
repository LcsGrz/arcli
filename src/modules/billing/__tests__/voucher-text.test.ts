import { describe, expect, it } from 'vitest';

import { testingBanner } from '../../../ui/components';
import { formatVoucherText, type VoucherTextParts } from '../voucher-text';

/*
 * El orden de lo que muestra un comprobante emitido en la terminal: el banner de testing, los avisos, la vista previa
 * y el resultado. En un lote los avisos de cada uno van debajo de su recuadro; en el asistente, que ya mostró la vista
 * previa antes de preguntar, el texto empieza por el resultado.
 */

const BANNER = 'Estás en TESTING';
const PREVIEW = 'Fila de la vista previa';
const WARNING = 'Un aviso del comprobante';
const CAE = '76123456789012';

const PARTS: VoucherTextParts = {
  dryRun: false,
  environment: 'testing',
  preview: [PREVIEW],
  raw: () => ({}),
  response: { errors: [], events: [], observaciones: [], status: 'aprobado', suggestions: [] },
  summary: [['CAE', CAE]],
  title: 'Factura C',
  warnings: [WARNING],
};

describe('formatVoucherText', () => {
  it('por defecto: el banner, los avisos, la vista previa y el resultado, en ese orden', () => {
    const text = formatVoucherText(PARTS);
    const order = [BANNER, WARNING, PREVIEW, CAE].map((part) => text.indexOf(part));

    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('en un lote, los avisos van debajo del resultado y arriba solo queda el banner', () => {
    const text = formatVoucherText(PARTS, { warningsBelow: true });
    const order = [PREVIEW, CAE, WARNING].map((part) => text.indexOf(part));

    expect(text.startsWith(`${testingBanner()}\n\n`)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('con la vista previa ya mostrada, empieza por el resultado: sin banner, avisos ni vista previa', () => {
    const text = formatVoucherText(PARTS, { previewShown: true });

    expect(text).toContain(CAE);
    expect(text).not.toContain(BANNER);
    expect(text).not.toContain(WARNING);
    expect(text).not.toContain(PREVIEW);
  });

  it('con la vista previa ya mostrada, el aviso que recién se supo al emitir sale igual, una vez', () => {
    const text = formatVoucherText(
      { ...PARTS, warnings: [WARNING, 'Lo confirmamos'], warningsOnEmission: ['Lo confirmamos'] },
      { previewShown: true },
    );

    expect(text.split('Lo confirmamos')).toHaveLength(2);
    expect(text).not.toContain(WARNING);
  });
});
