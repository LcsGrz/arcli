import { describe, expect, it } from 'vitest';

import { buildVoucherReview, reviewHasErrors, serializeVoucherReview } from '../voucher-review';

describe('buildVoucherReview', () => {
  const review = buildVoucherReview({
    errors: [
      { code: 'INPUT_VALIDATION_ERROR', index: 4, message: 'Falta el dato: monto.', suggestion: null },
      {
        causeCode: 'UNEXPECTED_ERROR',
        code: 'INPUT_VALIDATION_ERROR',
        index: 2,
        message: 'No se pudo consultar el padrón.',
        suggestion: 'Reintentá.',
      },
    ],
    valid: [
      { index: 3, warnings: ['La fecha es futura.'] },
      { index: 1, warnings: [] },
    ],
  });

  it('cada uno en el orden del archivo, con su estado, y el resumen con los índices de cada estado', () => {
    expect(review.items.map(({ index, state }) => [index, state])).toEqual([
      [1, 'valido'],
      [2, 'con-errores'],
      [3, 'con-avisos'],
      [4, 'con-errores'],
    ]);
    expect(review.summary).toEqual({ 'con-avisos': [3], 'con-errores': [2, 4], valido: [1] });
    expect(reviewHasErrors(review)).toBe(true);
  });

  it('en el --json, cada error como un ítem de BATCH_VALIDATION_ERROR sin índice, con codigoCausa si lo trae', () => {
    expect(serializeVoucherReview(review)).toEqual({
      comprobantes: [
        { avisos: [], errores: [], estado: 'valido', indice: 1 },
        {
          avisos: [],
          errores: [
            {
              codigo: 'INPUT_VALIDATION_ERROR',
              codigoCausa: 'UNEXPECTED_ERROR',
              error: 'No se pudo consultar el padrón.',
              sugerencia: 'Reintentá.',
            },
          ],
          estado: 'con-errores',
          indice: 2,
        },
        { avisos: ['La fecha es futura.'], errores: [], estado: 'con-avisos', indice: 3 },
        {
          avisos: [],
          errores: [{ codigo: 'INPUT_VALIDATION_ERROR', error: 'Falta el dato: monto.', sugerencia: null }],
          estado: 'con-errores',
          indice: 4,
        },
      ],
      resumen: { conAvisos: 1, conErrores: 2, validos: 1 },
    });
  });

  it('sin errores, los avisos no son errores', () => {
    expect(reviewHasErrors(buildVoucherReview({ errors: [], valid: [{ index: 1, warnings: ['Aviso.'] }] }))).toBe(
      false,
    );
  });
});
