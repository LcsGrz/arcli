import { AppError } from '../../lib/errors/app-error';
import type { EmitDecisionSource } from '../emission/emit-decision';

import { type BatchItemError, toBatchItemError } from './billing.batch';
import { type BillingInputOptions, resolveBillingInput, type ResolvedBillingInput } from './billing.input';
import { parseBillingJsonInput, readBillingJsonItems } from './billing.json-input';
import { batchSaveClientErrors } from './billing.save-client';
import type { BillingCommandInput } from './billing.schemas';
import { withSpreadsheetColumn } from './billing.spreadsheet';
import { isEnvironmentError } from './voucher-review';

export interface BillingInputPlan {
  /** Posicion en el lote (desde 1) de cada item de `inputs`. */
  readonly inputIndexes: number[];
  readonly inputs: BillingCommandInput[];
  /** Items del lote que no se pudieron leer; el comando no emite nada si hay alguno. */
  readonly invalidItems: BatchItemError[];
  /**
   * `--cargar` trajo un array: es un lote aunque tenga un solo elemento (sale como array y con errores
   * `BATCH_*`). Un objeto o los flags son un comprobante suelto.
   */
  readonly isBatch: boolean;
  readonly modeSource: EmitDecisionSource;
  /** La fila de la planilla de cada item del lote, en orden, si `--cargar` trajo una. */
  readonly rows?: readonly number[];
  /** Cantidad de items del lote (1 si no hay lote). */
  readonly total: number;
}

type BillingInputContext = Omit<BillingInputOptions, 'file'>;

interface BillingInputPlanOptions extends BillingInputContext {
  /**
   * Con `--revisar`: el error de un comprobante suelto (un objeto o los flags) queda en `invalidItems` con el índice 1,
   * como el de un item de un lote, en lugar de cortar.
   */
  readonly collectErrors?: boolean;
  readonly rows?: BillingInputPlan['rows'];
  /**
   * El JSON de `--cargar` sin validar; `undefined` es que no hay archivo. Una fila de la planilla que no se pudo leer es
   * su `AppError`, en su lugar.
   */
  readonly source?: unknown;
}

/** El nivel mas fuerte de los que decidieron emitir o no en algun comprobante. */
function strongestModeSource(resolved: readonly ResolvedBillingInput[]): EmitDecisionSource {
  const bySource = (source: EmitDecisionSource) => resolved.some(({ modeSource }) => modeSource === source);

  return (['flags', 'file'] as const).find(bySource) ?? 'default';
}

/** Se leen todos y se juntan los errores, para informarlos de una vez en lugar de cortar en el primero. */
function resolveBatch(
  items: readonly unknown[],
  context: BillingInputContext,
  rows: BillingInputPlan['rows'],
): BillingInputPlan {
  const resolved: ResolvedBillingInput[] = [];
  const inputIndexes: number[] = [];
  const invalidItems: BatchItemError[] = [];

  items.forEach((item, position) => {
    try {
      if (item instanceof AppError) {
        throw item;
      }

      resolved.push(resolveBillingInput({ ...context, batch: true, file: parseBillingJsonInput(item) }));
      inputIndexes.push(position + 1);
    } catch (error) {
      const invalid = toBatchItemError(position + 1, error);

      invalidItems.push(rows ? { ...invalid, message: withSpreadsheetColumn(error, invalid.message) } : invalid);
    }
  });

  // Un alias de `--guardar-cliente` o `guardarCliente` es de un solo receptor del lote (CLIENTES-1 PR 5, P4).
  const aliasErrors = batchSaveClientErrors(
    resolved.map(({ input }) => input),
    inputIndexes,
    typeof context.flags?.guardarCliente === 'string',
  );
  const failed = new Set(aliasErrors.map(({ index }) => index));
  const kept = resolved.flatMap((entry, position) => {
    const index = inputIndexes[position];

    return index === undefined || failed.has(index) ? [] : [{ entry, index }];
  });

  return {
    inputIndexes: kept.map(({ index }) => index),
    inputs: kept.map(({ entry }) => entry.input),
    invalidItems: [...invalidItems, ...aliasErrors],
    isBatch: true,
    modeSource: strongestModeSource(resolved),
    ...(rows && { rows }),
    total: items.length,
  };
}

/** Los comprobantes de un comando: un lote, o uno solo (un objeto o los flags), que falla con su propio error. */
export function resolveBillingInputPlan({
  collectErrors = false,
  rows,
  source,
  ...context
}: BillingInputPlanOptions): BillingInputPlan {
  const items = source === undefined ? [] : readBillingJsonItems(source);

  if (Array.isArray(source)) {
    return resolveBatch(items, context, rows);
  }

  try {
    const file = source === undefined ? undefined : parseBillingJsonInput(items[0]);
    const { input, modeSource } = resolveBillingInput({ ...context, file });

    return { inputIndexes: [1], inputs: [input], invalidItems: [], isBatch: false, modeSource, total: 1 };
  } catch (error) {
    // Lo del entorno no es del comprobante: corta como siempre, también con `--revisar`.
    if (!collectErrors || isEnvironmentError(error)) {
      throw error;
    }

    return {
      inputIndexes: [],
      inputs: [],
      invalidItems: [toBatchItemError(1, error)],
      isBatch: false,
      modeSource: 'default',
      total: 1,
    };
  }
}
