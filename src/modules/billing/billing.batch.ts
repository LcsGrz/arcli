import { ZodError } from 'zod';

import { AppError } from '../../lib/errors/app-error';
import { isArcaDown } from '../../lib/errors/connection-error';
import type { ErrorCode } from '../../lib/errors/error-codes';
import { causeCodeOf, summarizeError } from '../../lib/errors/error-summary';
import { errorText } from '../../lib/files/file-error';

import { summarizeZodError } from './billing.zod-errors';

export interface BatchItemError {
  /** El `detalles.codigoCausa` que daria ese comprobante solo, si lo trae. */
  readonly causeCode?: ErrorCode;
  /** El `codigo` que daria ese comprobante solo. */
  readonly code: ErrorCode;
  /** Posicion en el lote, empezando en 1. */
  readonly index: number;
  readonly message: string;
  /** La fila de la planilla de `--cargar`, como se ve al abrirla. Solo si vino de una. */
  readonly row?: number;
  /** La `sugerencia` que daria ese comprobante solo. */
  readonly suggestion: string | null;
  /** Su error, solo si fallo porque ARCA no contesta: el comprobante puede estar bien. No sale en el JSON. */
  readonly unanswered?: unknown;
}

function describeBatchItemError(error: unknown): string {
  return error instanceof ZodError ? summarizeZodError(error) : errorText(error);
}

/** El error de un comprobante del lote; `index` es su posicion, empezando en 1. */
export function toBatchItemError(index: number, error: unknown): BatchItemError {
  const { code, suggestion } = summarizeError(error);

  const causeCode = causeCodeOf(error);

  return {
    ...(causeCode && { causeCode }),
    code,
    index,
    message: describeBatchItemError(error),
    suggestion,
    ...(isArcaDown(error) && { unanswered: error }),
  };
}

/** Las claves de `detalles` del `--json`: son contrato. */
type BatchValidationDetails = {
  readonly comprobantes: ReadonlyArray<{
    readonly codigo: ErrorCode;
    readonly error: string;
    /** Solo si `--cargar` trajo una planilla. */
    readonly fila?: number;
    readonly indice: number;
    readonly sugerencia: string | null;
    readonly codigoCausa?: ErrorCode;
  }>;
};

/** Uno o mas comprobantes del lote no pasan la validacion. Se detecta antes de emitir: no se emitio ninguno. */
export class BatchValidationError extends AppError {
  declare public readonly details: BatchValidationDetails;

  public constructor(
    public readonly errors: readonly BatchItemError[],
    total: number,
  ) {
    const lines = errors.map(
      (item) => `${item.row === undefined ? `#${item.index}` : `Fila ${item.row}`}: ${item.message}`,
    );

    super(
      [
        errors.length === 1
          ? `1 de ${total} ${total === 1 ? 'comprobante' : 'comprobantes'} del lote tiene errores. No se emitió ninguno.`
          : `${errors.length} de ${total} comprobantes del lote tienen errores. No se emitió ninguno.`,
        '',
        ...lines,
      ].join('\n'),
      {
        code: 'BATCH_VALIDATION_ERROR',
        details: {
          comprobantes: errors.map((item) => ({
            codigo: item.code,
            error: item.message,
            indice: item.index,
            sugerencia: item.suggestion,
            ...(item.causeCode && { codigoCausa: item.causeCode }),
            ...(item.row !== undefined && { fila: item.row }),
          })),
        } satisfies BatchValidationDetails,
      },
    );
    this.name = 'BatchValidationError';
  }
}
