import { isArcaDown } from '../../lib/errors/connection-error';
import { errorText } from '../../lib/files/file-error';
import type { ArcliEnvironment } from '../config/config.schemas';
import { EmissionUncertainError, type SentVoucher } from '../emission/emission.errors';
import { ReusedRequestIdError } from '../emission/emission-failure';
import {
  ABANDONED_REASON,
  EmissionDelayedError,
  type EmissionInterruption,
  EmissionStoppedError,
} from '../emission/emission-interruption';
import type { BeforeSending } from '../emission/send-voucher';
import type { PendingAnswer, PendingRecorder, PendingSaveReport, PendingSending } from '../pending/pending-recorder';
import type { NewPending, PendingRequest, StoredPending } from '../pending/pending-store';
import { alreadyIssuedNotice, confirmedByQueryNotice, type SentCheck } from '../pending/pending-verification';
import type { RepeatedSale } from '../pending/repeated-sale';
import type { UnsentVoucher } from '../pending/unsent';

import {
  BatchEmissionError,
  type BatchItemError,
  BatchValidationError,
  RepeatedBatchError,
  toBatchItemError,
} from './billing.batch';
import { RepeatedSaleError } from './repeated-sale.errors';

/** Si es un lote y de cuantos: lo que hace falta al emitir. */
export interface BatchScope {
  /** Entro un array: se trata como lote aunque tenga un solo item. */
  readonly isBatch: boolean;
  /**
   * Los lugares del lote, desde 1, que se sacaron antes de emitir (la vista del lote en la terminal). No van en `items`
   * de `emitBatch`: si el lote se corta, no quedan sin procesar ni cuentan en "Procesados: N de M".
   */
  readonly excluded?: readonly number[];
  readonly total: number;
}

/** Lo que hace falta de un plan para informar cada fallo con su lugar en el lote. */
export interface BatchPlan extends BatchScope {
  /** La posicion en el lote, desde 1, de cada item que se pudo leer. */
  readonly inputIndexes: readonly number[];
  readonly invalidItems: readonly BatchItemError[];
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

  return { errors: [...errors].sort((left, right) => left.index - right.index), resolved };
}

/**
 * Lo que dejo una emision. El error es un dato y no una excepcion, para que nunca se pierda lo que ya se proceso: quien
 * llama lo entrega antes de informar el error. Que este la clave `error` es lo que dice que se corto.
 */
export type EmissionOutcome<R> =
  | { readonly results: R[] }
  | {
      readonly error: unknown;
      readonly results: R[];
      /**
       * No se mandó ninguno porque estas ventas ya están emitidas (`error` lo dice). Si la persona contesta que son otras, se
       * emite de nuevo con sus pendientes en `seen`.
       */
      readonly repeated?: readonly RepeatedSale[];
      /** Los que se pueden dejar pendientes: ARCA no contesta y su llamada que emite no empezo. */
      readonly unsent?: readonly UnsentVoucher[];
    };

/** Los items que no se mandaron porque ARCA no contesta, y ese error: en un lote, el del que fallo. */
interface NotSent<T> {
  readonly cause: unknown;
  readonly items: readonly T[];
}

/** Lo de `EmissionOutcome`, con los items que no se mandaron en lugar de sus pendientes. */
type BatchOutcome<T, R> =
  | {
      readonly error: unknown;
      readonly notSent?: NotSent<T>;
      readonly repeated?: readonly RepeatedSale[];
      readonly results: R[];
    }
  | { readonly results: R[] };

/** Con el numero ya pedido, se vio que alguna ya esta emitida: no hay que mandarla. */
class RepeatedFound extends Error {
  constructor(readonly sales: readonly RepeatedSale[]) {
    super('Ya hay una venta igual emitida.');
  }
}

/** Con qué ver si alguna de las que se van a mandar ya salió (`createRepeatedSaleGuard`). */
export interface RepeatedCheck<T> {
  readonly check: () => Promise<readonly RepeatedSale[]>;
  readonly environment: ArcliEnvironment;
  readonly recheck: (item: T, request: PendingRequest, onlyThis: boolean) => Promise<readonly RepeatedSale[]>;
}

const GIVEN_UP = Symbol('se dejo de esperar');

/** Un comprobante que se mandó y hay que consultar: sin respuesta clara, o de la cola y rechazado. */
export interface UnansweredSending {
  /** El aviso, si ARCA lo confirma. */
  readonly notice: (unidentifiedReceiver: boolean) => string;
  readonly queued?: PendingSending;
}

/** Un comprobante que ya estaba en la cola y se vuelve a mandar. */
export interface RetriedPending {
  /** ARCA contestó que ya estaba autorizado: el resultado es el de ese, y no se emitió otro. */
  readonly onAlreadyIssued: () => void;
  /** Con `solicitud`, ya se había mandado con el mismo número. */
  readonly pending: Pick<StoredPending, 'id' | 'intento' | 'solicitud'>;
}

/**
 * Emite los items en orden, de a uno, y corta en el primero que falla: en un lote, con un `BatchEmissionError` que dice
 * cual y cuales faltan; uno suelto, con su propio error. `index` es el lugar de cada uno en el lote, desde 1.
 *
 * Lo que se deja de esperar (`abandoned`) no se envia despues ni llama a `onAnswered`, aunque ARCA conteste tarde.
 *
 * Con `pending`, cada uno queda en la cola antes de enviarse y se cierra con lo que paso: uno sin confirmar, antes de
 * devolver el error; uno con CAE, tambien si lo confirmo `verify`, despues de `onAnswered`, que guarda el comprobante (si
 * el proceso muere en el medio, queda abierto y se consulta su numero).
 *
 * Con `pending.retried`, el comprobante ya estaba en la cola: se toma en lugar de guardarse y, si no se puede, no se envia.
 * Si ARCA lo rechaza se consulta su numero antes de anotarlo, con cualquier codigo: puede ser que ya este autorizado.
 *
 * `notSent` son los que no se mandaron porque ARCA no contesta; con otro error, o cortado, ninguno. El que fallo va solo si
 * `beforeSending` no llego a pasar: es lo ultimo antes de la llamada que emite, asi que esa llamada no empezo.
 */
export async function emitBatch<T extends { readonly index: number }, R>(options: {
  /**
   * Con el numero pedido tiene que llamar a `saveBeforeSending` y, justo antes de la llamada que emite y sin nada
   * asincronico en el medio, a `beforeSending`.
   */
  readonly emit: (
    item: T,
    position: number,
    beforeSending: BeforeSending,
    /** `request`, la solicitud con su numero: hace falta con `repeated`. */
    saveBeforeSending: (build: () => NewPending, request?: PendingRequest) => Promise<void>,
  ) => Promise<R>;
  readonly interruption?: EmissionInterruption;
  /** Si ese resultado tiene CAE. */
  readonly isIssued?: (result: R) => boolean;
  readonly items: readonly T[];
  /** Cada resultado, antes de seguir con el proximo. */
  readonly onAnswered?: (item: T, result: R, position: number) => Promise<unknown>;
  /** La cola de pendientes. Sin ella, no se guarda nada antes de enviar. */
  readonly pending?: {
    readonly answerOf: (result: R) => PendingAnswer;
    /** Lo que no se pudo guardar o cerrar en la cola, para avisarlo. */
    readonly onReport: (result: R, report: PendingSaveReport) => void;
    readonly recorder: PendingRecorder;
    /** El unico item es uno que ya estaba en la cola. */
    readonly retried?: RetriedPending;
  };
  /**
   * Antes de mandar el primero, y otra vez con cada numero pedido, mira si alguno ya esta emitido. Sin nada mandado, no se
   * manda ninguno (`EmissionOutcome.repeated`); a mitad de un lote, se corta en ese.
   */
  readonly repeated?: RepeatedCheck<T>;
  readonly scope: BatchScope;
  /**
   * Consulta en ARCA el numero de uno que se envio sin respuesta clara, ya anotado como `sin-respuesta`. Confirmado, es
   * su resultado y el lote sigue. Nunca envia. Sin ella, o si se dejo de esperar, no se consulta.
   */
  readonly verify?: (item: T, sending: UnansweredSending) => Promise<SentCheck<R>>;
}): Promise<BatchOutcome<T, R>> {
  const { emit, interruption = {}, isIssued, items, onAnswered, pending, repeated, scope, verify } = options;
  const results: R[] = [];
  /** La posicion en el lote de cada resultado con CAE, en orden. */
  const issued: number[] = [];
  /** Los que pasaron por `beforeSending`: ARCA pudo haberlos recibido. */
  const handedOver = new Set<T>();
  let hasGivenUp = false;
  const givenUp = interruption.abandoned?.then((): typeof GIVEN_UP => {
    hasGivenUp = true;

    return GIVEN_UP;
  });

  function assertNotStopped(): void {
    if (hasGivenUp || interruption.shouldStop?.()) {
      throw new EmissionStoppedError();
    }
  }

  /** Corre un item y, si se abandona, deja de esperarlo. */
  async function emitOrGiveUp(item: T, position: number, queued: PendingSending | undefined): Promise<R> {
    const sent: SentVoucher[] = [];

    assertNotStopped();

    try {
      const emission = emit(
        item,
        position,
        (voucher) => {
          assertNotStopped();

          if (queued?.isLate()) {
            throw new EmissionDelayedError();
          }

          interruption.onSending?.(voucher);
          sent.push(voucher);
          handedOver.add(item);
        },
        async (build, request) => {
          assertNotStopped();

          if (repeated && request) {
            const sales = await repeated.recheck(item, request, handedOver.size > 0);

            if (sales.length > 0) {
              throw new RepeatedFound(sales);
            }

            assertNotStopped();
          }

          await queued?.save(build);
        },
      ).catch(async (error: unknown) => {
        // Aca y no despues de la carrera: si se dejo de esperar mientras se guardaba, igual no queda pendiente.
        if (sent.length === 0) {
          await queued?.cut();
        }

        throw error;
      });
      const result = await (givenUp ? Promise.race([emission, givenUp]) : emission);

      if (result !== GIVEN_UP) {
        return result as R;
      }

      const [inFlight] = sent;

      throw inFlight
        ? new EmissionUncertainError({ ...inFlight, cause: new Error(ABANDONED_REASON) })
        : new EmissionStoppedError();
    } catch (error) {
      if (sent.length > 0) {
        await queued?.unanswered({
          texto: error instanceof EmissionUncertainError ? error.details.causa : errorText(error),
        });
      }

      const [voucher] = sent;

      if (!voucher || !(error instanceof EmissionUncertainError)) {
        throw error;
      }

      return confirmOrFail(item, voucher, error, queued);
    }
  }

  /** Lo que se envio sin respuesta clara: el resultado, si ARCA lo confirma, o el error con lo que se sepa. */
  async function confirmOrFail(
    item: T,
    voucher: SentVoucher,
    error: EmissionUncertainError,
    queued: PendingSending | undefined,
  ): Promise<R> {
    const { cause } = error;
    /** ARCA no autorizo este envio: si el numero es el nuestro, es de uno anterior. */
    const retried = cause instanceof ReusedRequestIdError ? pending?.retried : undefined;
    const notice = retried
      ? alreadyIssuedNotice
      : (unidentified: boolean) => confirmedByQueryNotice(cause, unidentified);
    // Una falla al verificar no puede tapar que la emision quedo sin confirmar.
    const check: SentCheck<R> = verify && !hasGivenUp ? await verify(item, { notice, queued }).catch(() => ({})) : {};

    if ('confirmed' in check && check.confirmed !== undefined) {
      retried?.onAlreadyIssued();

      return check.confirmed;
    }

    const pendingId = queued && (queued.id() ?? false);

    throw new EmissionUncertainError({ ...voucher, cause, finding: check.finding, pendingId });
  }

  /**
   * Uno de la cola que ARCA rechazo: no se da por rechazado hasta ver que su numero sigue libre. Si es el nuestro, es su
   * resultado. Si no, lo que se vio ya quedo en la cola; si no se pudo ver, sigue sin confirmar.
   */
  async function settleRejected(
    item: T,
    result: R,
    { answerOf, retried }: NonNullable<typeof pending>,
    queued: PendingSending,
  ): Promise<{ readonly isAnswer: boolean; readonly result: R }> {
    // La primera emision, y una con CAE, se leen recien al cerrarla (`answered`): ahi un dato ilegible no cuesta el CAE.
    if (!retried || isIssued?.(result)) {
      return { isAnswer: true, result };
    }

    const answer = answerOf(result);

    if (!('rechazo' in answer)) {
      return { isAnswer: true, result };
    }

    // Mientras se consulta sigue `enviando`: si el proceso muere aca, vence y se lee sin confirmar.
    const check: SentCheck<R> =
      verify && !hasGivenUp ? await verify(item, { notice: alreadyIssuedNotice, queued }).catch(() => ({})) : {};

    if ('confirmed' in check && check.confirmed !== undefined) {
      retried.onAlreadyIssued();

      return { isAnswer: true, result: check.confirmed };
    }

    if (!check.isFree) {
      // Si ya quedo anotado lo que hay en su numero, esto no lo cambia.
      await queued.unanswered(answer.rechazo);
    }

    return { isAnswer: check.isFree === true, result };
  }

  /** No se mando nada: uno suelto, con el error de esa venta; un lote, con todas. */
  function stoppedBy(sales: readonly RepeatedSale[], environment: ArcliEnvironment): BatchOutcome<T, R> {
    const error = scope.isBatch
      ? new RepeatedBatchError({ environment, excluded: scope.excluded, sales, total: scope.total })
      : new RepeatedSaleError(sales[0]!, environment);

    return { error, repeated: sales, results: [] };
  }

  const already = (await repeated?.check()) ?? [];

  if (repeated && already.length > 0) {
    return stoppedBy(already, repeated.environment);
  }

  for (const [position, item] of items.entries()) {
    const queued = pending?.recorder.track(pending.retried?.pending);

    try {
      const emitted = await emitOrGiveUp(item, position, queued);
      const { isAnswer, result } =
        pending && queued ? await settleRejected(item, emitted, pending, queued) : { isAnswer: true, result: emitted };

      results.push(result);

      if (isIssued?.(result)) {
        issued.push(item.index);
      }

      await onAnswered?.(item, result, position);

      if (pending && isAnswer) {
        const report = await queued?.answered(() => pending.answerOf(result));

        if (report) {
          pending.onReport(result, report);
        }
      }
    } catch (thrown) {
      if (repeated && thrown instanceof RepeatedFound && handedOver.size === 0) {
        return stoppedBy(thrown.sales, repeated.environment);
      }

      const error =
        repeated && thrown instanceof RepeatedFound
          ? new RepeatedSaleError(thrown.sales[0]!, repeated.environment)
          : thrown;
      const isCut = hasGivenUp || interruption.shouldStop?.();
      const left = isCut || !isArcaDown(error) ? [] : items.slice(position).filter((other) => !handedOver.has(other));
      const notSent = left.length > 0 ? { cause: error, items: left } : undefined;

      if (!scope.isBatch) {
        return { error, notSent, results };
      }

      return {
        error: new BatchEmissionError({
          cause: error,
          emitted: results.length,
          excluded: scope.excluded,
          failedIndex: item.index,
          stopped:
            hasGivenUp || error instanceof EmissionStoppedError
              ? {
                  issued,
                  message: interruption.stopMessage?.() ?? 'Se cortó el lote.',
                }
              : undefined,
          total: scope.total,
        }),
        notSent,
        results,
      };
    }
  }

  return { results };
}

/**
 * El aviso de cada respuesta de ARCA, con su posicion en la lista que se emite (desde 0). Se espera antes de seguir con
 * el proximo. Si falla, al llamarlo o despues, se ignora: el comprobante ya esta emitido y su resultado llega igual en
 * `results`, asi que no corta el lote ni puede verse como no emitido. Quien necesite saber que fallo lo anota adentro.
 */
export type OnEmitted<R> = (result: R, position: number) => Promise<void> | void;

export async function notifyEmitted<R>(onEmitted: OnEmitted<R> | undefined, result: R, position: number): Promise<R> {
  try {
    await onEmitted?.(result, position);
  } catch {
    // Ver OnEmitted.
  }

  return result;
}
