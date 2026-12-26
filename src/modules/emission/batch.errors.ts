import { AppError } from '../../lib/errors/app-error';
import type { ErrorCode } from '../../lib/errors/error-codes';
import { causeDetails } from '../../lib/errors/error-summary';
import { errorText } from '../../lib/files/file-error';
import { expected } from '../../lib/objects/expected';
import { type BatchRows, hasPlaceRange, ofPlace, placeList, rowOf } from '../../lib/text/batch-place';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { RepeatedSale } from '../pending/repeated-sale';

import { EmissionUncertainError, suggestQueued } from './emission.errors';
import { EmissionStoppedError } from './emission-interruption';
import { RepeatedSaleError, repeatedSaleLine, repeatedSaleNotices, repeatedSalesTitle } from './repeated-sale.errors';

/** Las claves de `detalles` del `--json`: son contrato. */
type BatchEmissionDetails = {
  readonly procesados: number;
  readonly fallo: number;
  /** La fila de `fallo`, solo si `--cargar` trajo una planilla. */
  readonly fila?: number;
  readonly sinProcesar: readonly number[];
  /** Solo si el que fallo puede haberse emitido, o una venta igual ya está emitida (`ventasIguales`). */
  readonly sinConfirmar?: number;
  /** El numero del que quedo sin confirmar: solo con `sinConfirmar`. */
  readonly numero?: number;
  /** El id de su fila en la cola de pendientes, si se pudo guardar: solo con `sinConfirmar`. */
  readonly pendiente?: string;
  /** Las que no se mandaron porque una igual, que había quedado sin confirmar, ya está emitida. */
  readonly ventasIguales?: ReadonlyArray<{
    readonly cae: string;
    /** Solo si `--cargar` trajo una planilla. */
    readonly fila?: number;
    readonly indice: number;
    readonly numero: number;
    readonly pendiente: string;
  }>;
  readonly total: number;
  /** El `codigo` que daria solo el comprobante que fallo; `CANCELLED` si no se llego a enviar (una señal o una demora). */
  readonly codigoCausa: ErrorCode;
};

/** Los lugares y, con un rango, tambien cuantos son. */
const countedPlaces = (
  indexes: readonly number[],
  rows: BatchRows,
  join?: (labels: readonly string[]) => string,
): string => `${placeList(indexes, rows, join)}${hasPlaceRange(indexes, rows) ? ` (${indexes.length})` : ''}`;

/** Los que quedaron sin procesar: los ultimos del lote, salvo los que se sacaron. */
function describePending(pending: readonly number[], rows: BatchRows): string[] {
  return pending.length > 0
    ? [`Sin procesar: ${countedPlaces(pending, rows, rows ? undefined : (labels) => labels.join(', '))}.`]
    : [];
}

/** Los que se sacaron del lote antes de emitir: no se emiten ni quedan pendientes. */
function describeExcluded(excluded: readonly number[], rows: BatchRows): string[] {
  return excluded.length > 0
    ? [
        `No se ${excluded.length === 1 ? 'emite porque lo' : 'emiten porque los'} sacaste: ${countedPlaces(excluded, rows)}.`,
      ]
    : [];
}

/** Los que tienen CAE, en un lote que corto quien lo corrio. */
function describeIssued(issued: readonly number[], rows: BatchRows): string[] {
  return issued.length > 0
    ? [`Ya se ${issued.length === 1 ? 'emitió' : 'emitieron'}: ${countedPlaces(issued, rows)}.`]
    : [];
}

/** La sugerencia de un lote cortado, en dos: dejar pendientes los que faltan cambia solo la segunda. */
interface BatchNextSteps {
  /** Lo que ya paso: no recargar los emitidos y verificar el que quedo sin confirmar. */
  readonly done?: string;
  /** Reintentar los que quedaron sin procesar. */
  readonly retry?: string;
}

/**
 * Que hacer con un lote cortado. Los procesados pueden incluir rechazados, que no se emitieron: manda el CAE. Sin uno
 * sin confirmar, fallo antes de la llamada que emite (ERR-16): la sugerencia de la causa no se copia, porque habla de
 * un comprobante solo.
 */
function describeNextSteps(batch: {
  /** Los procesados o, si se sabe, solo los que tienen CAE. */
  readonly emitted: number;
  readonly pending: readonly number[];
  /** Como seguir con el que quedo sin confirmar. */
  readonly uncertain?: string;
}): BatchNextSteps {
  const emitted = 'Los procesados con CAE ya se emitieron: recordá no volver a cargarlos.';

  if (batch.uncertain !== undefined) {
    return {
      done: [...(batch.emitted > 0 ? [emitted] : []), batch.uncertain].join(' '),
      retry: batch.pending.length > 0 ? 'Después reintentá únicamente los que quedaron sin procesar.' : undefined,
    };
  }

  return batch.emitted > 0
    ? { done: emitted, retry: 'El resto no se emitió: reintentá únicamente los que quedaron sin procesar.' }
    : { retry: 'No se emitió ninguno: podés reintentar los que quedaron sin procesar.' };
}

/** Que hacer con el que quedo sin confirmar: su id en la cola o, si no se guardo, verificar su numero. */
function describeUncertain(
  { details: { entorno, pendiente }, finding, retryNote, verifyComparison }: EmissionUncertainError,
  place: string,
): string {
  return pendiente === undefined
    ? [`Verificá el ${place} antes de reintentarlo.`, verifyComparison].filter(Boolean).join(' ')
    : [suggestQueued({ environment: entorno, finding, pendingId: pendiente }, `El ${place}`), retryNote]
        .filter(Boolean)
        .join(' ');
}

/** `fila`, si vino de una planilla. */
function rowDetail(index: number, rows: BatchRows): { readonly fila?: number } {
  const fila = rowOf(index, rows);

  return fila === undefined ? {} : { fila };
}

/** `sinConfirmar`, `numero` y `pendiente` son del primero, como en un lote cortado. */
function repeatedDetails(sales: readonly RepeatedSale[], rows: BatchRows) {
  const [first] = sales;

  return {
    ...(first && { numero: first.numero, pendiente: first.pending.id, sinConfirmar: first.index }),
    ventasIguales: sales.map(({ cae, index, numero, pending }) => ({
      cae,
      ...rowDetail(index, rows),
      indice: index,
      numero,
      pendiente: pending.id,
    })),
  };
}

/**
 * No se mando ninguno del lote: en la cola habia ventas iguales a algunos, sin confirmar, y ya estan emitidas. La proxima
 * vez no frenan, y salen todos.
 */
export class RepeatedBatchError extends AppError {
  declare public readonly details: BatchEmissionDetails;

  public constructor(options: {
    readonly environment: ArcliEnvironment;
    readonly excluded?: readonly number[];
    readonly rows?: BatchRows;
    /** Al menos una, por su lugar. */
    readonly sales: readonly RepeatedSale[];
    readonly total: number;
  }) {
    const { environment, rows, sales, total } = options;
    const { index: failed } = expected(sales[0], 'la venta igual');
    const skipped = new Set([...(options.excluded ?? []), ...sales.map(({ index }) => index)]);
    const notices = sales.flatMap((sale) => repeatedSaleNotices(sale, environment));

    super(
      [
        `No se mandó ninguno. ${repeatedSalesTitle(sales.length)}.`,
        '',
        ...sales.map((sale) => repeatedSaleLine(sale, rows)),
      ].join('\n'),
      {
        code: 'BATCH_EMISSION_ERROR',
        details: {
          procesados: 0,
          fallo: failed,
          ...rowDetail(failed, rows),
          sinProcesar: Array.from({ length: total }, (_, offset) => offset + 1).filter((index) => !skipped.has(index)),
          ...repeatedDetails(sales, rows),
          total,
          codigoCausa: 'EMISSION_UNCERTAIN',
        } satisfies BatchEmissionDetails,
        suggestion: [
          sales.length === 1
            ? 'Si es la misma, ya está emitida: sacala del archivo. Si es otra venta, repetí el comando y salen todas.'
            : 'Las que sean las mismas ya están emitidas: sacalas del archivo. Si son otras ventas, repetí el comando y salen todas.',
          ...new Set(notices),
        ].join(' '),
      },
    );
    this.name = 'RepeatedBatchError';
  }
}

/**
 * La emision se corto a mitad del lote (red, ARCA). Los resultados ya emitidos se imprimen antes que este
 * error, para que nadie los vuelva a cargar y los duplique.
 */
export class BatchEmissionError extends AppError {
  declare public readonly details: BatchEmissionDetails;

  /** Lo corto una señal antes de enviar el que seguia. `codigoCausa` no alcanza: `CANCELLED` tambien es una demora. */
  public readonly isCutBySignal: boolean;

  /** Las dos partes de `suggestion`. */
  public readonly nextSteps: BatchNextSteps;

  public constructor(options: {
    readonly cause: unknown;
    readonly emitted: number;
    /** Los lugares del lote que se sacaron antes de emitir: no cuentan en el total ni quedan sin procesar. */
    readonly excluded?: readonly number[];
    readonly failedIndex: number;
    /** La fila de cada lugar, si vino de una planilla. */
    readonly rows?: BatchRows;
    /** Lo corto quien lo corrio y no un fallo: como se dice y los indices que tienen CAE. */
    readonly stopped?: { readonly issued: readonly number[]; readonly message: string };
    readonly total: number;
  }) {
    const { rows, stopped } = options;
    const failed = ofPlace(options.failedIndex, rows);
    const uncertain = options.cause instanceof EmissionUncertainError ? options.cause : undefined;
    const repeated = options.cause instanceof RepeatedSaleError ? options.cause.sale : undefined;
    // Si el fallo fue antes de la llamada que emite (login, ultimo numero), ese comprobante tampoco se proceso. Uno que ya
    // esta emitido no queda sin procesar: reintentarlo lo duplicaria.
    const firstPending = uncertain || repeated ? options.failedIndex + 1 : options.failedIndex;
    const excluded = new Set(options.excluded);
    const pending = Array.from(
      { length: options.total - firstPending + 1 },
      (_, offset) => firstPending + offset,
    ).filter((index) => !excluded.has(index));
    // `detalles.total` sigue siendo el del archivo: con sacados no hay `--json` (la vista es solo en la terminal).
    const emitting = options.total - excluded.size;
    const nextSteps = describeNextSteps({
      emitted: stopped ? stopped.issued.length : options.emitted,
      pending,
      uncertain: uncertain && describeUncertain(uncertain, failed),
    });

    super(
      [
        ...(stopped
          ? [stopped.message, ...describeIssued(stopped.issued, rows)]
          : [`El lote se interrumpió en el comprobante ${failed}: ${errorText(options.cause)}`]),
        `Procesados: ${options.emitted} de ${emitting}.`,
        ...describePending(pending, rows),
        ...describeExcluded(
          [...excluded].sort((left, right) => left - right),
          rows,
        ),
        // Con el corte de quien lo corrio, el mensaje de la causa no va: lo que se vio en su numero, si.
        ...(stopped && uncertain?.findingText ? [uncertain.findingText] : []),
        ...(uncertain
          ? [
              uncertain.details.pendiente === undefined
                ? `El ${failed} puede haberse emitido: verificalo con \`${uncertain.verifyCommand}\` antes de reintentarlo.`
                : `El ${failed} puede haberse emitido.`,
            ]
          : []),
      ].join('\n'),
      {
        code: 'BATCH_EMISSION_ERROR',
        details: {
          procesados: options.emitted,
          fallo: options.failedIndex,
          ...rowDetail(options.failedIndex, rows),
          sinProcesar: pending,
          ...(uncertain
            ? {
                sinConfirmar: options.failedIndex,
                numero: uncertain.details.numero,
                ...(uncertain.details.pendiente === undefined ? {} : { pendiente: uncertain.details.pendiente }),
              }
            : {}),
          ...(repeated ? repeatedDetails([repeated], rows) : {}),
          total: options.total,
          ...causeDetails(options.cause),
        } satisfies BatchEmissionDetails,
        screenNote: uncertain?.screenNote,
        suggestion: [
          nextSteps.done,
          nextSteps.retry,
          repeated && `El ${failed} ya está emitido: si es otra venta, volvé a cargarlo.`,
        ]
          .filter(Boolean)
          .join(' '),
      },
    );
    this.name = 'BatchEmissionError';
    this.nextSteps = nextSteps;
    this.isCutBySignal = options.cause instanceof EmissionStoppedError;
  }
}
