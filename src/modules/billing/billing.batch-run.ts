import type { BatchScope } from '../emission/emit-batch';

import { type BatchItemError, BatchValidationError, toBatchItemError } from './billing.batch';

/** Lo que hace falta de un plan para informar cada fallo con su lugar en el lote. */
export interface BatchPlan extends BatchScope {
  /** La posicion en el lote, desde 1, de cada item que se pudo leer. */
  readonly inputIndexes: readonly number[];
  readonly invalidItems: readonly BatchItemError[];
  /** La fila de la planilla de cada item del lote, en orden, si `--cargar` trajo una. */
  readonly rows?: readonly number[];
}

/**
 * Prepara un lote antes de emitir: `resolve` completa cada item con lo que hay que consultar en ARCA (IVA receptor del
 * padron, cotizacion) y le aplica las reglas de negocio. En un lote no corta en el primer fallo: junta todos, con su
 * indice, en un solo `BatchValidationError`, y no se emite ninguno. Con un comprobante suelto (no un array) el error
 * sale tal cual, como siempre.
 */
export async function prepareBatch<T, R>(options: {
  readonly inputs: readonly T[];
  readonly plan: BatchPlan;
  readonly resolve: (input: T, index: number) => Promise<R>;
}): Promise<R[]> {
  const { plan } = options;
  const { errors, resolved } = await settleBatch({
    ...options,
    onError: (_index, error) => {
      if (!plan.isBatch) {
        throw error;
      }
    },
  });

  if (errors.length > 0) {
    throw new BatchValidationError(errors, plan.total);
  }

  return resolved;
}

/** Lo que dejó preparar un lote sin cortar: los que pasaron, con su lugar, y los errores de los demás, en orden. */
export interface SettledBatch<R> {
  readonly errors: BatchItemError[];
  readonly resolved: R[];
}

/**
 * Como `prepareBatch`, pero sin tirar: junta los errores de todos, también los de un comprobante suelto, y devuelve
 * los que pasaron. Es la revisión de `--revisar`: la misma validación que antes de emitir, sin emitir. `onError` puede
 * tirar para cortar en ese item.
 */
export async function settleBatch<T, R>(options: {
  readonly inputs: readonly T[];
  readonly onError: (index: number, error: unknown) => void;
  readonly plan: BatchPlan;
  readonly resolve: (input: T, index: number) => Promise<R>;
}): Promise<SettledBatch<R>> {
  const { inputs, onError, plan, resolve } = options;
  const resolved: R[] = [];
  const errors: BatchItemError[] = [...plan.invalidItems];

  // Secuencial a proposito: cada servicio de ARCA reutiliza su ticket WSAA.
  for (const [position, input] of inputs.entries()) {
    const index = plan.inputIndexes[position];

    // `resolveBillingInputPlan` arma `inputs` e `inputIndexes` juntos, uno por item: siempre hay posicion.
    if (index === undefined) {
      throw new Error(`El plan del lote no tiene la posición del item ${position + 1}.`);
    }

    try {
      resolved.push(await resolve(input, index));
    } catch (error) {
      onError(index, error);
      errors.push(toBatchItemError(index, error));
    }
  }

  return {
    errors: errors
      .map((error) => {
        const row = plan.rows?.[error.index - 1];

        return row === undefined ? error : { ...error, row };
      })
      .sort((left, right) => left.index - right.index),
    resolved,
  };
}
