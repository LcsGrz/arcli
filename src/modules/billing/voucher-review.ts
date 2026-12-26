import type { ErrorCode } from '../../lib/errors/error-codes';
import { summarizeError } from '../../lib/errors/error-summary';
import { issuerJson } from '../../lib/identity/run-issuer';
import { type BatchRows, rowOf } from '../../lib/text/batch-place';
import { isExportTokenError } from '../export/export.tables';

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
  /**
   * Los avisos que no son de un comprobante, como el del certificado por vencer: no cambian el estado de ninguno. En
   * texto ya salen aparte, así que quien llama solo los pasa con `--json`.
   */
  readonly generalWarnings: readonly string[];
  /** En el orden del archivo. */
  readonly items: readonly ReviewedVoucher[];
  /** La fila de cada lugar, si vino de una planilla. */
  readonly rows?: BatchRows;
  /** Los índices de cada estado, en orden: suman el total. */
  readonly summary: Readonly<Record<VoucherReviewState, readonly number[]>>;
}

/**
 * Arma la revisión con los que pasaron la validación (con sus avisos) y los errores de los demás. Un comprobante con
 * error no trae avisos: la validación corta en su primer error.
 */
export function buildVoucherReview(options: {
  readonly errors: readonly BatchItemError[];
  readonly generalWarnings?: readonly string[];
  readonly rows?: BatchRows;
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
    generalWarnings: options.generalWarnings ?? [],
    items,
    rows: options.rows,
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
  /** Solo si hay avisos que no son de un comprobante (el certificado por vencer). */
  readonly avisos?: readonly string[];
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
    /** Solo si `--cargar` trajo una planilla. */
    readonly fila?: number;
    readonly indice: number;
  }>;
  /** Solo con más de un CUIT. */
  readonly emisor?: ReturnType<typeof issuerJson>['emisor'];
  readonly resumen: { readonly conAvisos: number; readonly conErrores: number; readonly validos: number };
}

export function serializeVoucherReview(review: VoucherReview): SerializedVoucherReview {
  return {
    comprobantes: review.items.map((item) => {
      const fila = rowOf(item.index, review.rows);

      return {
        avisos: item.warnings,
        errores: item.errors.map((error) => ({
          codigo: error.code,
          error: error.message,
          sugerencia: error.suggestion,
          ...(error.causeCode && { codigoCausa: error.causeCode }),
        })),
        estado: item.state,
        indice: item.index,
        ...(fila !== undefined && { fila }),
      };
    }),
    ...issuerJson(),
    resumen: {
      conAvisos: review.summary['con-avisos'].length,
      conErrores: review.summary['con-errores'].length,
      validos: review.summary.valido.length,
    },
    ...(review.generalWarnings.length > 0 && { avisos: review.generalWarnings }),
  };
}

/** Los `codigo` que no dependen de un comprobante sino del entorno: la base local, la config, el certificado, ARCA. */
const ENVIRONMENT_CODES: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'ARCA_UNAVAILABLE',
  'CANCELLED',
  'CERTIFICATE_CUIT_MISMATCH',
  'CERTIFICATE_ENVIRONMENT_UNKNOWN',
  'CERTIFICATE_EXPIRED',
  'CERTIFICATE_INVALID',
  'CERTIFICATE_KEY_MISMATCH',
  'CONFIGURATION_ERROR',
  'FCE_SERVICE_NOT_AUTHORIZED',
  'LOCAL_DATA_ERROR',
  'PADRON_SERVICE_NOT_AUTHORIZED',
  'TRANSIENT_ERROR',
  'UNEXPECTED_ERROR',
  'WSCDC_SERVICE_NOT_AUTHORIZED',
  'WSFEX_SERVICE_NOT_AUTHORIZED',
  'WSFE_SERVICE_NOT_AUTHORIZED',
]);

/**
 * Si un error de `--revisar` es del entorno y no del comprobante: la base de clientes ilegible o tomada, el login con
 * ARCA (WSAA), la red, un servicio no autorizado o el certificado. Esos cortan el comando con su error, como siempre;
 * lo que depende de la entrada (la validación, el padrón o la cotización que no se pudo usar, el asociado, un cliente
 * guardado que no existe) queda en el comprobante, también si vino de una consulta que falló por la red (su
 * `codigoCausa`), como en el lote de emitir. Un error de WSFEX por el token es del acceso, como en las tablas de la E.
 *
 * `UNEXPECTED_ERROR` como código principal también cubre un bug de programación: en un lote corta la revisión entera,
 * mientras que en el lote de emitir sigue por ítem. Es a propósito: con un error así no se sabe qué dice la revisión
 * de los demás.
 */
export function isEnvironmentError(error: unknown): boolean {
  return ENVIRONMENT_CODES.has(summarizeError(error).code) || isExportTokenError(error);
}
