import type { Command } from 'commander';

import { expected } from '../../lib/objects/expected';
import { findRequestedPendings, type RequestedPending } from '../../modules/pending/pending-discard';
import {
  hasRejection,
  isAllIssued,
  leftForReviewNotice,
  localSaveOfVoucher,
  notDoubtfulError,
  notEmittedError,
  otherSaleIdError,
  retryClientNotices,
  retryLocalSaves,
  retryNotShownNotices,
  type RetryReport,
  serializeRetry,
} from '../../modules/pending/pending-retry.presenter';
import type { RetryItem, RetryResult } from '../../modules/pending/pending-retry.types';
import { isDoubtful } from '../../modules/pending/pending-retry-results';
import type { StoredPending } from '../../modules/pending/pending-store';
import { repeatedIdsNotice } from '../../modules/pending/pendings.presenter';
import { writeCommandOutput } from '../command-output';
import { isInteractiveTerminal } from '../interactive-terminal';
import { guardEmission } from '../interruption';
import { LOCAL_RECORDS_WAITING_TEXT, withLocalSaveWarnings, writeLocalSaveNoticesAfterJson } from '../local-records';
import { createProgress } from '../progress';

import { REJECTED_EXIT_CODE } from './billing.command.shared';
import {
  createPendingsContext,
  type PendingsContext,
  readPendings,
  resolvePendingsRuntime,
} from './pending.command.shared';
import {
  askRetryConfirmation,
  askRetryDate,
  QUERYING_PENDINGS,
  readDate,
  recordEmitted,
  type RetryDateQuestion,
  retrySubject,
  runRetry,
  untilCancelled,
  writeRetryReport,
} from './pending-retry.command.shared';

/*
 * `arcli pendientes reintentar`: emite lo que quedó pendiente con `retryPendings` (src/modules/pending/pending-retry.ts).
 * Acá se decide a quién se le pregunta: sin `--emitir` y sin una persona que confirme, no se manda nada.
 */

export interface RetryPendingsOptions {
  readonly emitir?: boolean;
  readonly esOtraVenta?: boolean;
  readonly fecha?: string;
}

/** Como en una emisión común: en el `--json`, lo que pasó al guardarlo va en los `avisos` del comprobante. */
function withSaveWarnings(result: RetryResult): RetryResult {
  if (result.kind === 'sin-emitir' || !result.voucher) {
    return result;
  }

  const { voucher } = result;
  const subject = localSaveOfVoucher(voucher);

  return {
    ...result,
    voucher:
      voucher.servicio === 'wsfe'
        ? { ...voucher, result: withLocalSaveWarnings(voucher.result, subject) }
        : { ...voucher, result: withLocalSaveWarnings(voucher.result, subject) },
  };
}

interface Selection {
  readonly notices: readonly string[];
  readonly requested: readonly RequestedPending[];
}

/** Los de los ids o, sin ids, todos menos los que tiene que revisar una persona. */
async function selectPendings(context: PendingsContext, ids: readonly string[]): Promise<Selection> {
  if (ids.length > 0) {
    const { repeated, requested } = await readPendings(context, (store) => findRequestedPendings(store, ids));

    return { notices: repeatedIdsNotice(repeated), requested };
  }

  const all = await readPendings(context, (store) => store.list());
  const requested = all.filter(({ estado }) => estado !== 'a-revisar').map((pending) => ({ pending }));

  return { notices: leftForReviewNotice(all.length - requested.length, context.environment), requested };
}

/** El dudoso que `--es-otra-venta` manda con otro número. */
function findOtherSale({ requested }: Selection, { environment }: PendingsContext): StoredPending | undefined {
  const [item] = requested;

  if (!item || !('pending' in item)) {
    return undefined;
  }

  if (!isDoubtful(item.pending)) {
    throw notDoubtfulError(item.pending, environment);
  }

  return item.pending;
}

export async function retryPendingsCommand(
  ids: readonly string[],
  { emitir: emits = false, esOtraVenta = false, fecha }: RetryPendingsOptions,
  command: Command,
): Promise<void> {
  // Lo mal escrito, antes de tocar nada.
  const chosenDate = fecha === undefined ? undefined : readDate(fecha);

  if (esOtraVenta && ids.length !== 1) {
    throw otherSaleIdError();
  }

  const context = createPendingsContext(command);
  const { environment, json } = context;
  const asks = !emits && !json && isInteractiveTerminal();
  const selection = await selectPendings(context, ids);
  const otherSale = esOtraVenta ? findOtherSale(selection, context) : undefined;
  const pendings = selection.requested.flatMap((item) => ('pending' in item ? [item.pending] : []));

  /** Lo que se habría emitido, si nadie podía confirmarlo. */
  const notConfirmed = new Map<string, RetryItem>();

  async function deliver(results: readonly RetryResult[], certificateNotices: readonly string[] = []): Promise<void> {
    const byId = new Map(results.map((result) => [result.pending.id, result]));
    const reports = selection.requested.map((requested): RetryReport => {
      if (!('pending' in requested)) {
        return { kind: 'id-desconocido', requested };
      }

      // `retryPendings` da un resultado por pendiente.
      const result = expected(byId.get(requested.pending.id), 'el resultado de un pendiente');
      const item = notConfirmed.get(requested.pending.id);

      return item && result.kind === 'sin-emitir' && result.reason === 'cancelado'
        ? { item, kind: 'falta-emitir' }
        : { kind: 'reintentado', result: json ? withSaveWarnings(result) : result };
    });
    if (json) {
      writeCommandOutput(json, {
        json: () =>
          serializeRetry(reports, environment, [
            ...certificateNotices,
            ...selection.notices,
            ...retryNotShownNotices(reports, environment),
            ...retryClientNotices(reports),
          ]),
        text: () => '',
      });
      await writeLocalSaveNoticesAfterJson(retryLocalSaves(results, environment));
    } else {
      writeRetryReport(reports, environment, { notices: selection.notices });
    }

    await context.pendings.writeNotices();

    if (isAllIssued(reports)) {
      return;
    }

    const exitCode = hasRejection(reports) ? REJECTED_EXIT_CODE : 1;

    // En texto ya se dijo qué pasó con cada uno: otro panel de error lo repetiría.
    if (json) {
      throw notEmittedError(reports, exitCode);
    }

    process.exitCode = exitCode;
  }

  if (pendings.length === 0) {
    await deliver([]);

    return;
  }

  const services = new Set(pendings.map(({ servicio }) => servicio));
  const { runtime, warnings } = resolvePendingsRuntime(command, services);
  const progress = createProgress(json);
  const asking = untilCancelled();

  async function chooseDate(question: RetryDateQuestion): Promise<string | undefined> {
    if (chosenDate !== undefined || !asks) {
      return chosenDate;
    }

    progress.stop();

    const answer = await asking(() => askRetryDate(question), undefined);

    progress.show(QUERYING_PENDINGS);

    return answer;
  }

  async function confirm(items: readonly RetryItem[]): Promise<boolean> {
    progress.stop();

    if (!emits && !asks) {
      items.forEach((item) => notConfirmed.set(item.pending.id, item));

      return false;
    }

    const isConfirmed = emits || (await asking(() => askRetryConfirmation(items, environment, otherSale), false));

    if (isConfirmed) {
      progress.show(`Emitiendo ${retrySubject(items)} en ARCA...`);
    }

    return isConfirmed;
  }

  try {
    progress.show(QUERYING_PENDINGS);
    await guardEmission<RetryResult>(
      { json, onCut: progress.stop },
      (interruption) =>
        runRetry(interruption, {
          chooseDate,
          confirm,
          onWaiting: () => progress.show(LOCAL_RECORDS_WAITING_TEXT),
          otherSale,
          pendings,
          runtime,
          store: context.pendings.store,
        }),
      async ({ results }) => {
        progress.stop();
        recordEmitted(results);
        await deliver(results, warnings);
      },
    );
  } finally {
    progress.stop();
  }
}
