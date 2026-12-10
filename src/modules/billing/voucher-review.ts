import { InputValidationError } from '../../lib/errors/app-error';
import type { ErrorCode } from '../../lib/errors/error-codes';

import type { BatchItemError } from './billing.batch';

/*
 * `--revisar` (en cada comando de comprobante): la misma validación que antes de emitir, sin emitir, con el resultado
 * de cada comprobante. A, B, C, FCE y recibos la arman con `reviewBilling`; la E y sus notas, con su vista previa.
 */

/** Cómo quedó un comprobante revisado. Los tres no se pisan: uno con errores no cuenta sus avisos. */
type VoucherReviewState = 'con-avisos' | 'con-errores' | 'valido';

export interface ReviewedVoucher {
  readonly errors: readonly BatchItemError[];
  /** Su lugar en el archivo, desde 1; 1 si es un comprobante suelto. */
  readonly index: number;
  readonly state: VoucherReviewState;
  readonly warnings: readonly string[];
}

export interface VoucherReview {
  /** En el orden del archivo. */
  readonly items: readonly ReviewedVoucher[];
  /** Los índices de cada estado, en orden: suman el total. */
  readonly summary: Readonly<Record<VoucherReviewState, readonly number[]>>;
}

/**
 * Arma la revisión con los que pasaron la validación (con sus avisos) y los errores de los demás. Un comprobante con
 * error no trae avisos: la validación corta en su primer error.
 */
export function buildVoucherReview(options: {
  readonly errors: readonly BatchItemError[];
  readonly valid: ReadonlyArray<{ readonly index: number; readonly warnings: readonly string[] }>;
}): VoucherReview {
  const errorsByIndex = new Map<number, BatchItemError[]>();

  for (const error of options.errors) {
    errorsByIndex.set(error.index, [...(errorsByIndex.get(error.index) ?? []), error]);
  }

  const items: ReviewedVoucher[] = [
    ...options.valid
      .filter(({ index }) => !errorsByIndex.has(index))
      .map(({ index, warnings }) => ({
        errors: [],
        index,
        state: warnings.length > 0 ? ('con-avisos' as const) : ('valido' as const),
        warnings,
      })),
    ...[...errorsByIndex].map(([index, errors]) => ({
      errors,
      index,
      state: 'con-errores' as const,
      warnings: [],
    })),
  ].sort((left, right) => left.index - right.index);
  const indexesOf = (state: VoucherReviewState) =>
    items.filter((item) => item.state === state).map(({ index }) => index);

  return {
    items,
    summary: {
      'con-avisos': indexesOf('con-avisos'),
      'con-errores': indexesOf('con-errores'),
      valido: indexesOf('valido'),
    },
  };
}

export function reviewHasErrors(review: VoucherReview): boolean {
  return review.summary['con-errores'].length > 0;
}

/** Las claves del `--json` de `--revisar`: son contrato (docs/input-output.md). */
interface SerializedVoucherReview {
  readonly comprobantes: ReadonlyArray<{
    readonly avisos: readonly string[];
    /** Las claves de un item de `BATCH_VALIDATION_ERROR`, sin `indice`: ya está afuera. */
    readonly errores: ReadonlyArray<{
      readonly codigo: ErrorCode;
      readonly codigoCausa?: ErrorCode;
      readonly error: string;
      readonly sugerencia: string | null;
    }>;
    readonly estado: VoucherReviewState;
    readonly indice: number;
  }>;
  readonly resumen: { readonly conAvisos: number; readonly conErrores: number; readonly validos: number };
}

export function serializeVoucherReview(review: VoucherReview): SerializedVoucherReview {
  return {
    comprobantes: review.items.map((item) => ({
      avisos: item.warnings,
      errores: item.errors.map((error) => ({
        codigo: error.code,
        error: error.message,
        sugerencia: error.suggestion,
        ...(error.causeCode && { codigoCausa: error.causeCode }),
      })),
      estado: item.state,
      indice: item.index,
    })),
    resumen: {
      conAvisos: review.summary['con-avisos'].length,
      conErrores: review.summary['con-errores'].length,
      validos: review.summary.valido.length,
    },
  };
}

/**
 * Los flags que solo tienen sentido al emitir: con `--revisar`, que nunca emite, son un error de entrada y no se
 * ignoran. Como `--emitir` con `--previsualizar`, el mensaje nombra los dos.
 */
const FLAGS_ONLY_FOR_EMISSION = [
  '--emitir',
  '--previsualizar',
  '--exportar-pdf',
  '--pdf',
  '--guardar-cliente',
] as const;

export type EmissionOnlyFlag = (typeof FLAGS_ONLY_FOR_EMISSION)[number];

/** `used` dice si quien corre el comando escribió ese flag. */
export function assertReviewWithoutEmissionFlags(used: (flag: EmissionOnlyFlag) => boolean): void {
  const flag = FLAGS_ONLY_FOR_EMISSION.find(used);

  if (flag) {
    throw new InputValidationError(
      `Usá \`--revisar\` o \`${flag}\`, no los dos: \`--revisar\` revisa sin emitir nada.`,
    );
  }
}
