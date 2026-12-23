import { ZodError } from 'zod';

import { AppError } from '../../lib/errors/app-error';
import { isArcaDown } from '../../lib/errors/connection-error';
import type { ErrorCode } from '../../lib/errors/error-codes';
import { causeCodeOf, causeDetails, summarizeError } from '../../lib/errors/error-summary';
import { errorText } from '../../lib/files/file-error';
import { joinWithAnd } from '../../lib/text/join-with-and';
import type { ArcliEnvironment } from '../config/config.schemas';
import { EmissionUncertainError } from '../emission/emission.errors';
import { EmissionStoppedError } from '../emission/emission-interruption';
import type { RepeatedSale } from '../pending/repeated-sale';

import { summarizeZodError } from './billing.zod-errors';
import { RepeatedSaleError, repeatedSaleLine, repeatedSaleNotices, repeatedSalesTitle } from './repeated-sale.errors';

export interface BatchItemError {
  /** El `detalles.codigoCausa` que daria ese comprobante solo, si lo trae. */
  readonly causeCode?: ErrorCode;
  /** El `codigo` que daria ese comprobante solo. */
  readonly code: ErrorCode;
  /** Posicion en el lote, empezando en 1. */
  readonly index: number;
  readonly message: string;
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
    const lines = errors.map((item) => `#${item.index}: ${item.message}`);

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
          })),
        } satisfies BatchValidationDetails,
      },
    );
    this.name = 'BatchValidationError';
  }
}

/** Las claves de `detalles` del `--json`: son contrato. */
type BatchEmissionDetails = {
  readonly procesados: number;
  readonly fallo: number;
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
    readonly indice: number;
    readonly numero: number;
    readonly pendiente: string;
  }>;
  readonly total: number;
  /** El `codigo` que daria solo el comprobante que fallo; `CANCELLED` si no se llego a enviar (una señal o una demora). */
  readonly codigoCausa: ErrorCode;
};

/** Los seguidos juntos: de tres en adelante, el rango (`#3 a #5`). Tambien la linea de la vista del lote. */
export function formatIndexRuns(indexes: readonly number[]): string[] {
  const runs: number[][] = [];

  for (const index of indexes) {
    const run = runs.at(-1);

    if (run?.at(-1) === index - 1) {
      run.push(index);
    } else {
      runs.push([index]);
    }
  }

  return runs.flatMap((run) =>
    run.length < 3 ? run.map((index) => `#${index}`) : [`#${run[0]} a #${run[run.length - 1]}`],
  );
}

/** Con un rango, tambien la cantidad. */
function formatCount(indexes: readonly number[], labels: readonly string[]): string {
  return labels.length < indexes.length ? ` (${indexes.length})` : '';
}

/** Los que quedaron sin procesar: los ultimos del lote, salvo los que se sacaron. */
function describePending(pending: readonly number[]): string[] {
  const labels = formatIndexRuns(pending);

  return labels.length > 0 ? [`Sin procesar: ${labels.join(', ')}${formatCount(pending, labels)}.`] : [];
}

/** Los que se sacaron del lote antes de emitir: no se emiten ni quedan pendientes. */
function describeExcluded(excluded: readonly number[]): string[] {
  const labels = formatIndexRuns(excluded);

  return labels.length > 0
    ? [
        `No se ${excluded.length === 1 ? 'emite porque lo' : 'emiten porque los'} sacaste: ${joinWithAnd(labels)}${formatCount(excluded, labels)}.`,
      ]
    : [];
}

/** Los que tienen CAE, en un lote que corto quien lo corrio. */
function describeIssued(issued: readonly number[]): string[] {
  const labels = formatIndexRuns(issued);

  return labels.length > 0
    ? [`Ya se ${issued.length === 1 ? 'emitió' : 'emitieron'}: ${joinWithAnd(labels)}${formatCount(issued, labels)}.`]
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
  readonly uncertainIndex?: number;
  /** Como leer la verificacion (`verifyComparison`): en la E no hay. */
  readonly uncertainComparison?: string;
}): BatchNextSteps {
  const emitted = 'Los procesados con CAE ya se emitieron: recordá no volver a cargarlos.';

  if (batch.uncertainIndex !== undefined) {
    return {
      done: [
        ...(batch.emitted > 0 ? [emitted] : []),
        `Verificá el #${batch.uncertainIndex} antes de reintentarlo.`,
        ...(batch.uncertainComparison ? [batch.uncertainComparison] : []),
      ].join(' '),
      retry: batch.pending.length > 0 ? 'Después reintentá únicamente los que quedaron sin procesar.' : undefined,
    };
  }

  return batch.emitted > 0
    ? { done: emitted, retry: 'El resto no se emitió: reintentá únicamente los que quedaron sin procesar.' }
    : { retry: 'No se emitió ninguno: podés reintentar los que quedaron sin procesar.' };
}

/** `sinConfirmar`, `numero` y `pendiente` son del primero, como en un lote cortado. */
function repeatedDetails(sales: readonly RepeatedSale[]) {
  const [first] = sales;

  return {
    ...(first && { numero: first.numero, pendiente: first.pending.id, sinConfirmar: first.index }),
    ventasIguales: sales.map(({ cae, index, numero, pending }) => ({
      cae,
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
    /** Al menos una, por su lugar. */
    readonly sales: readonly RepeatedSale[];
    readonly total: number;
  }) {
    const { environment, sales, total } = options;
    const skipped = new Set([...(options.excluded ?? []), ...sales.map(({ index }) => index)]);
    const notices = sales.flatMap((sale) => repeatedSaleNotices(sale, environment));

    super(
      [`No se mandó ninguno. ${repeatedSalesTitle(sales.length)}.`, '', ...sales.map(repeatedSaleLine)].join('\n'),
      {
        code: 'BATCH_EMISSION_ERROR',
        details: {
          procesados: 0,
          fallo: sales[0]!.index,
          sinProcesar: Array.from({ length: total }, (_, offset) => offset + 1).filter((index) => !skipped.has(index)),
          ...repeatedDetails(sales),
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
    /** Lo corto quien lo corrio y no un fallo: como se dice y los indices que tienen CAE. */
    readonly stopped?: { readonly issued: readonly number[]; readonly message: string };
    readonly total: number;
  }) {
    const { stopped } = options;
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
      uncertainIndex: uncertain ? options.failedIndex : undefined,
      uncertainComparison: uncertain?.verifyComparison,
    });

    super(
      [
        ...(stopped
          ? [stopped.message, ...describeIssued(stopped.issued)]
          : [
              `El lote se interrumpió en el comprobante #${options.failedIndex}: ${describeBatchItemError(options.cause)}`,
            ]),
        `Procesados: ${options.emitted} de ${emitting}.`,
        ...describePending(pending),
        ...describeExcluded([...excluded].sort((left, right) => left - right)),
        // Con el corte de quien lo corrio, el mensaje de la causa no va: lo que se vio en su numero, si.
        ...(stopped && uncertain?.findingText ? [uncertain.findingText] : []),
        ...(uncertain
          ? [
              `El #${options.failedIndex} puede haberse emitido: verificalo con \`${uncertain.verifyCommand}\` antes de reintentarlo.`,
            ]
          : []),
      ].join('\n'),
      {
        code: 'BATCH_EMISSION_ERROR',
        details: {
          procesados: options.emitted,
          fallo: options.failedIndex,
          sinProcesar: pending,
          ...(uncertain
            ? {
                sinConfirmar: options.failedIndex,
                numero: uncertain.details.numero,
                ...(uncertain.details.pendiente === undefined ? {} : { pendiente: uncertain.details.pendiente }),
              }
            : {}),
          ...(repeated ? repeatedDetails([repeated]) : {}),
          total: options.total,
          ...causeDetails(options.cause),
        } satisfies BatchEmissionDetails,
        screenNote: uncertain?.queuedNote,
        suggestion: [
          nextSteps.done,
          nextSteps.retry,
          repeated && `El #${options.failedIndex} ya está emitido: si es otra venta, volvé a cargarlo.`,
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
