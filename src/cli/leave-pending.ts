import { AppError } from '../lib/errors/app-error';
import type { BatchRows } from '../lib/text/batch-place';
import { BatchValidationError } from '../modules/billing/billing.batch';
import type { ArcliEnvironment } from '../modules/config/config.schemas';
import { BatchEmissionError } from '../modules/emission/batch.errors';
import { leavePending, type LeftPendings, type UnsentVoucher } from '../modules/pending/unsent';
import { leftOutText, notSavedPendingsText, savedPendingsText } from '../modules/pending/unsent.presenter';
import { BATCH_VALIDATION_HINT, noticePanel, writeTerminalError } from '../ui';

import { reportCliError, serializeCliError } from './error-output';
import { confirm } from './interactive/prompts';
import type { DeliveryInterruption } from './interruption';
import type { LocalPendings } from './local-records';
import { isPromptCancellation } from './prompt-cancellation';
import { ReportedError } from './reported-error';

/*
 * Dejar pendiente lo que no se llegó a mandar porque ARCA no contesta, igual en los cinco lugares que emiten: la
 * pregunta, el guardado y como se dice.
 */

export interface LeavePendingOptions {
  readonly environment: ArcliEnvironment;
  /** Vino en un lote de más de uno: cada comprobante se nombra por su lugar. */
  readonly isBatch: boolean;
  readonly pendings: LocalPendings;
  /** La fila de cada lugar, si vino de una planilla. */
  readonly rows?: BatchRows;
  readonly unsent: readonly UnsentVoucher[];
  /** Se contestó que sí y se guardó: queda para emitirlo desde Pendientes. */
  readonly onLeft?: () => void;
  /** Mientras se entrega una emisión, las preguntas van ahí (`DeliveryInterruption`). */
  readonly whileAsking?: DeliveryInterruption['whileAsking'];
}

/** Esc, Ctrl+C y una señal que ya cortó son "No". */
async function askToLeave({ unsent, whileAsking = (ask) => ask() }: LeavePendingOptions): Promise<boolean> {
  const count = unsent.length;
  const [question, yes] =
    count > 1
      ? [`¿Dejamos pendientes los ${count} que faltan?`, 'Sí, dejarlos pendientes']
      : ['¿Lo dejamos pendiente?', 'Sí, dejarlo pendiente'];

  try {
    return (await whileAsking(() => confirm(question, yes, 'No', undefined, { compactTop: true }))) ?? false;
  } catch (error) {
    if (isPromptCancellation(error)) {
      return false;
    }

    throw error;
  }
}

/** Lo que la sugerencia de un lote dice que se vuelva a cargar: con los que faltan ya pendientes, los duplicaría. */
function retryText(error: unknown): string | undefined {
  return error instanceof BatchEmissionError
    ? error.nextSteps.retry
    : error instanceof BatchValidationError
      ? BATCH_VALIDATION_HINT
      : undefined;
}

/** El error de un lote sin `retryText`, para mostrarlo antes de preguntar o con algo ya guardado. Uno solo, tal cual. */
export function withoutRetry(error: unknown): unknown {
  if (!(error instanceof BatchEmissionError || error instanceof BatchValidationError)) {
    return error;
  }

  const { code, details, message, screenNote } = error;
  const done = error instanceof BatchEmissionError ? error.nextSteps.done : undefined;

  return new AppError(message, {
    cause: error,
    code,
    details,
    screenNote,
    suggestion: done ?? 'Con `arcli estado` ves si ARCA responde.',
  });
}

async function tell(error: unknown, left: LeftPendings, options: LeavePendingOptions): Promise<void> {
  const saved = savedPendingsText(left, options);
  const notSaved = [notSavedPendingsText(left, options), leftOutText(error, left, options.rows)]
    .filter(Boolean)
    .join(' ');

  if (saved) {
    writeTerminalError(() => noticePanel(saved, 'success'));
  }

  if (notSaved) {
    writeTerminalError(() => noticePanel(notSaved, 'warning'));
  }

  await options.pendings.writeNotices();
}

/**
 * Con el error ya a la vista (`withoutRetry`), pregunta y guarda. Si no quedó ninguno, dice qué volver a cargar. Devuelve
 * si se dijo que sí, aunque después no se haya podido guardar.
 */
export async function offerToLeavePending(error: unknown, options: LeavePendingOptions): Promise<boolean> {
  const accepted = await askToLeave(options);
  const left = accepted ? await leavePending(options.pendings.store, options.unsent) : undefined;
  const retry = retryText(error);

  if (left?.saved.length) {
    options.onLeft?.();
  }

  if (left) {
    await tell(error, left, options);
  }

  if (retry && !left?.saved.length) {
    writeTerminalError(() => noticePanel(retry, 'muted'));
  }

  return accepted;
}

/**
 * El mismo error, con los ids de lo guardado. La sugerencia dice qué quedó pendiente y qué no; si quedó alguno, sin mandar
 * a reintentarlo.
 */
function withPendings(
  error: unknown,
  left: LeftPendings,
  options: { readonly isArray: boolean; readonly notLeft?: string } & LeavePendingOptions,
): AppError {
  const { codigo, detalles, error: message, sugerencia } = serializeCliError(error);
  const ids = left.saved.map(({ id }) => id);
  const added = options.isArray ? { pendientes: ids } : ids.length > 0 ? { pendiente: ids[0] } : undefined;
  const batchDone = error instanceof BatchEmissionError && ids.length > 0;
  const notices = [
    savedPendingsText(left, options),
    notSavedPendingsText(left, options),
    leftOutText(error, left, options.rows),
    options.notLeft,
    ...options.pendings.takeNotices().map(({ text }) => text),
  ];

  return new AppError(message, {
    cause: error,
    code: codigo,
    details: detalles || added ? { ...detalles, ...added } : undefined,
    suggestion: [batchDone ? error.nextSteps.done : sugerencia, ...notices].filter(Boolean).join(' ') || undefined,
  });
}

/**
 * En un comando que falló con `error`: sin nada para dejar pendiente, o en un script sin `--dejar-pendiente`, lo tira tal
 * cual. Siempre termina con un error: el comprobante no se emitió.
 */
export async function failLeavingPending(
  error: unknown,
  options: {
    /** `--dejar-pendiente`: guarda sin preguntar. */
    readonly flag: boolean;
    /** Hay una terminal. */
    readonly interactive: boolean;
    /** `--cargar` trajo un array: los ids van en `pendientes`, aunque sea uno. */
    readonly isArray: boolean;
    readonly json: boolean;
    /** Con `unsent` vacío: por qué no se puede dejar pendiente. Con el flag, se dice. */
    readonly notLeft?: string;
  } & LeavePendingOptions,
): Promise<never> {
  const { flag, interactive, json, notLeft, pendings, unsent } = options;

  if (flag && notLeft) {
    if (json) {
      throw withPendings(error, { notSaved: [], saved: [] }, options);
    }

    reportCliError(error, false);
    writeTerminalError(() => noticePanel(notLeft, 'warning'));
    throw new ReportedError(error);
  }

  if (unsent.length === 0 || (!flag && (json || !interactive))) {
    throw error;
  }

  if (json) {
    throw withPendings(error, await leavePending(pendings.store, unsent), options);
  }

  if (flag) {
    // Primero se guarda: el error dice qué hacer según lo que quedó.
    const left = await leavePending(pendings.store, unsent);

    reportCliError(left.saved.length > 0 ? withoutRetry(error) : error, false);
    await tell(error, left, options);
  } else {
    reportCliError(withoutRetry(error), false);
    await offerToLeavePending(error, options);
  }

  throw new ReportedError(error);
}
