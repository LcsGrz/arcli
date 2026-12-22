import { AppError } from '../lib/errors/app-error';
import type { ArcliEnvironment } from '../modules/config/config.schemas';
import { leavePending, type LeftPendings, type UnsentVoucher } from '../modules/pending/unsent';
import { notSavedPendingsText, savedPendingsText } from '../modules/pending/unsent.presenter';
import { noticePanel, writeTerminalError } from '../ui';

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
  readonly unsent: readonly UnsentVoucher[];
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

async function saveAndTell(options: LeavePendingOptions): Promise<void> {
  const left = await leavePending(options.pendings.store, options.unsent);
  const saved = savedPendingsText(left, options);
  const notSaved = notSavedPendingsText(left, options);

  if (saved) {
    writeTerminalError(() => noticePanel(saved, 'success'));
  }

  if (notSaved) {
    writeTerminalError(() => noticePanel(notSaved, 'warning'));
  }

  await options.pendings.writeNotices();
}

/** Con el error ya a la vista, pregunta y guarda. Si se dijo que sí, aunque después no se haya podido guardar. */
export async function offerToLeavePending(options: LeavePendingOptions): Promise<boolean> {
  if (!(await askToLeave(options))) {
    return false;
  }

  await saveAndTell(options);

  return true;
}

/** El mismo error, con los ids de lo guardado y, si algo no se pudo guardar, el aviso al final de la sugerencia. */
function withPendings(
  error: unknown,
  left: LeftPendings,
  options: { readonly isArray: boolean } & LeavePendingOptions,
): AppError {
  const { codigo, detalles, error: message, sugerencia } = serializeCliError(error);
  const ids = left.saved.map(({ id }) => id);
  const added = options.isArray ? { pendientes: ids } : ids.length > 0 ? { pendiente: ids[0] } : undefined;
  const notices = [notSavedPendingsText(left, options), ...options.pendings.takeNotices().map(({ text }) => text)];

  return new AppError(message, {
    cause: error,
    code: codigo,
    details: detalles || added ? { ...detalles, ...added } : undefined,
    suggestion: [sugerencia, ...notices].filter(Boolean).join(' ') || undefined,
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
  } & LeavePendingOptions,
): Promise<never> {
  const { flag, interactive, json, pendings, unsent } = options;

  if (unsent.length === 0 || (!flag && (json || !interactive))) {
    throw error;
  }

  if (json) {
    throw withPendings(error, await leavePending(pendings.store, unsent), options);
  }

  reportCliError(error, false);

  if (flag) {
    await saveAndTell(options);
  } else {
    await offerToLeavePending(options);
  }

  throw new ReportedError(error);
}
