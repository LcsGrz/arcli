import { describe, expect, it, vi } from 'vitest';

import { InputValidationError } from '../../../lib/errors/app-error';
import { type BatchItemError, BatchValidationError } from '../billing.batch';
import { prepareBatch } from '../billing.batch-run';

const batch = (total: number, invalidItems: BatchItemError[] = []) => ({
  inputIndexes: Array.from({ length: total - invalidItems.length }, (_, position) => position + 1),
  invalidItems,
  isBatch: total > 1,
  total,
});
const oneItemBatch = { inputIndexes: [1], invalidItems: [], isBatch: true, total: 1 };

describe('prepareBatch', () => {
  it('con un solo comprobante deja pasar el error de la consulta como siempre', async () => {
    const original = new Error('El padrón no responde');

    await expect(
      prepareBatch({
        inputs: ['a'],
        plan: batch(1),
        resolve: async () => {
          throw original;
        },
      }),
    ).rejects.toBe(original);
  });

  it('junta los fallos de las consultas con los de validacion, con su indice, sin cortar en el primero', async () => {
    const plan = {
      inputIndexes: [1, 2, 4, 5],
      invalidItems: [{ code: 'INPUT_VALIDATION_ERROR' as const, index: 3, message: 'Falta monto.', suggestion: null }],
      isBatch: true,
      total: 5,
    };
    const resolve = vi.fn(async (input: string) => {
      if (input === 'sin-cotizacion') {
        throw new Error('ARCA no devolvió la cotización de DOL.');
      }

      if (input === 'invalido') {
        throw new InputValidationError('La factura A no admite IVA receptor "consumidor-final".');
      }

      return `${input}-resuelto`;
    });

    const run = prepareBatch({ inputs: ['ok', 'sin-cotizacion', 'invalido', 'ok'], plan, resolve });

    await expect(run).rejects.toThrow(BatchValidationError);
    await run.catch((error: BatchValidationError) => {
      expect(error.message).toContain('3 de 5 comprobantes del lote tienen errores. No se emitió ninguno.');
      expect(error.message).toContain('#2: ARCA no devolvió la cotización de DOL.');
      expect(error.details).toEqual({
        comprobantes: [
          { codigo: 'UNEXPECTED_ERROR', error: 'ARCA no devolvió la cotización de DOL.', indice: 2, sugerencia: null },
          { codigo: 'INPUT_VALIDATION_ERROR', error: 'Falta monto.', indice: 3, sugerencia: null },
          {
            codigo: 'INPUT_VALIDATION_ERROR',
            error: 'La factura A no admite IVA receptor "consumidor-final".',
            indice: 4,
            sugerencia: null,
          },
        ],
      });
    });
    expect(resolve).toHaveBeenCalledTimes(4);
  });

  it('devuelve lo resuelto, en orden, si todo es valido', async () => {
    await expect(
      prepareBatch({
        inputs: ['a', 'b'],
        plan: batch(2),
        resolve: async (input: string, index) => `${index} ${input}`,
      }),
    ).resolves.toEqual(['1 a', '2 b']);
  });
  it('en un lote de un solo comprobante informa el fallo con su indice', async () => {
    const run = prepareBatch({
      inputs: ['a'],
      plan: oneItemBatch,
      resolve: async () => {
        throw new Error('El padrón no responde');
      },
    });

    await expect(run).rejects.toThrow(BatchValidationError);
    await expect(run).rejects.toMatchObject({
      details: {
        comprobantes: [{ codigo: 'UNEXPECTED_ERROR', error: 'El padrón no responde', indice: 1, sugerencia: null }],
      },
    });
  });
});
