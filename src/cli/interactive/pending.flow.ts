import { Separator } from '@inquirer/core';

import { BACK } from '../../modules/interactive/wizard';
import { discardPending, needsArca } from '../../modules/pending/pending-discard';
import { leftForReviewNotice } from '../../modules/pending/pending-retry.presenter';
import type { RetryResult } from '../../modules/pending/pending-retry.types';
import { isDoubtful } from '../../modules/pending/pending-retry-results';
import type { StoredPending } from '../../modules/pending/pending-store';
import {
  discardCommand,
  formatPendingsAsText,
  joinParts,
  retryCommand,
  shortLabel,
  totalLabel,
} from '../../modules/pending/pendings.presenter';
import { createLocalRecorder } from '../../modules/vouchers/voucher-record-saving';
import { withCancellableQueries } from '../../services/arca/query-cancellation';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalOutput } from '../../ui';
import { loadArcaRuntime } from '../arca-runtime';
import {
  askToDiscard,
  createDiscardGateways,
  NOT_NEEDED,
  otherEnvironmentNotices,
  QUERYING_NUMBER,
  writeDiscardResult,
} from '../commands/pending.command.shared';
import {
  askRetryConfirmation,
  askRetryDate,
  QUERYING_PENDINGS,
  recordEmitted,
  retrySubject,
  runRetry,
  untilCancelled,
  writeRetryReport,
} from '../commands/pending-retry.command.shared';
import { LOCAL_RECORDS_WAITING_TEXT, openLocalVoucherRecords } from '../local-records';
import { promptCancellation } from '../prompt-cancellation';
import type { GlobalCliOptions } from '../types';

import { actionChoice } from './action-choice';
import { emitWaitingForArca, waitForArca } from './arca-wait';
import { openPendingScope, type PendingScope } from './pending-scope';
import type { PendingWatch } from './pending-watch';
import { chooseStep, fitPageSize, isPromptCancellation } from './prompts';

/*
 * Los comprobantes pendientes en el asistente: la lista, ver uno, emitirlos y descartarlos. Hace lo mismo que
 * `arcli pendientes`, `reintentar` y `descartar`, con las mismas preguntas y los mismos textos.
 */

const EMIT_ALL = 'emitir-todos';

interface Flow {
  readonly options: GlobalCliOptions;
  readonly watch: PendingWatch;
}

/** Antes de tocar uno: que termine lo que se verifica al abrir, así no se consulta dos veces a la vez. */
async function settle({ watch }: Flow): Promise<void> {
  await waitForArca('Verificando en ARCA si se emitió...', () => watch.settled(), { pending: true });
  watch.flush();
}

const listPanel = (scope: PendingScope, pendings: readonly StoredPending[], notices: readonly string[]) =>
  formatPendingsAsText(pendings, scope.environment, {
    legend: [
      `Desde la terminal: ${retryCommand(scope.environment)} los emite y ${discardCommand(scope.environment)} saca uno.`,
      ...notices,
    ],
  });

const optionName = (pending: StoredPending) => joinParts([shortLabel(pending), totalLabel(pending)]);

const isIssued = (result: RetryResult) => result.kind !== 'sin-emitir';

/** Emite esos pendientes. Devuelve `false` si se contestó que no en la confirmación: se vuelve a la lista. */
async function emitPendings(
  { options }: Flow,
  scope: PendingScope,
  pendings: readonly StoredPending[],
  { left = 0, otherSale }: { readonly left?: number; readonly otherSale?: StoredPending },
): Promise<boolean> {
  const { environment } = scope;
  const runtime = loadArcaRuntime(options);
  const asking = untilCancelled();
  let isDeclined = false;
  let known: readonly RetryResult[] = [];

  /** Sin confirmar no se dice que quedaron sin mandar; lo que resultó emitido se dice siempre. */
  async function deliver(results: readonly RetryResult[], isCancelled: boolean): Promise<void> {
    const shown = isCancelled ? results.filter(isIssued) : results;

    recordEmitted(shown);

    if (shown.length > 0) {
      writeRetryReport(
        shown.map((result) => ({ kind: 'reintentado', result })),
        environment,
        { notices: isCancelled ? [] : leftForReviewNotice(left, environment) },
      );
    }

    await scope.pendings.writeNotices();
  }

  try {
    await emitWaitingForArca<RetryResult>(
      QUERYING_PENDINGS,
      async (interruption, _setSpinnerText, progress) => {
        const outcome = await runRetry(interruption, {
          chooseDate: async (question) => {
            progress.stop();

            const answer = await asking(() => askRetryDate(question), undefined);

            progress.show(QUERYING_PENDINGS);

            return answer;
          },
          confirm: async (items) => {
            progress.stop();

            const isConfirmed =
              interruption.shouldStop?.() !== true &&
              (await asking(() => askRetryConfirmation(items, environment, otherSale), false));

            isDeclined = !isConfirmed;

            if (isConfirmed) {
              progress.show(`Emitiendo ${retrySubject(items)} en ARCA...`);
            }

            return isConfirmed;
          },
          onWaiting: () => progress.show(LOCAL_RECORDS_WAITING_TEXT),
          otherSale,
          pendings,
          runtime,
          store: scope.pendings.store,
        });

        known = outcome.results;

        return outcome;
      },
      ({ results }) => deliver(results, isDeclined),
    );
  } catch (error) {
    // Cortado antes de mandar: lo que ya se había cerrado al consultarlo no puede quedar sin decirse.
    if (isPromptCancellation(error)) {
      await deliver(known, true);
    }

    throw error;
  }

  if (asking.wasCancelled()) {
    throw promptCancellation();
  }

  return !isDeclined;
}

/** Descarta uno, como `arcli pendientes descartar`: antes consulta su número. */
async function discard({ options }: Flow, scope: PendingScope, pending: StoredPending): Promise<void> {
  const { config, cuit, environment, pendings } = scope;
  let isCut = false;
  const gateways = needsArca(pending)
    ? createDiscardGateways(loadArcaRuntime(options), new Set([pending.servicio]), (run) =>
        waitForArca(QUERYING_NUMBER, run, { query: true }).catch((error: unknown) => {
          isCut ||= isPromptCancellation(error);
          throw error;
        }),
      )
    : { exportHistory: NOT_NEEDED, history: NOT_NEEDED };
  const result = await discardPending(pending, {
    ...gateways,
    ask: askToDiscard,
    cancellable: (signal, run) => withCancellableQueries(signal, run, { login: true }),
    clock: systemClock,
    emisor: config.emisor,
    recorder: createLocalRecorder(openLocalVoucherRecords({ config, cuit, environment })),
    store: pendings.store,
  });

  if (isCut && result.kind === 'sin-descartar') {
    throw promptCancellation();
  }

  writeDiscardResult({ environment, requested: { pending }, result });
  await pendings.writeNotices();

  if (result.kind === 'sin-descartar' && result.stopped) {
    throw promptCancellation();
  }
}

/** El detalle de uno y lo que se puede hacer. Devuelve si hay que volver al menú. */
async function showPending(flow: Flow, scope: PendingScope, chosen: StoredPending): Promise<boolean> {
  writeTerminalOutput(
    formatPendingsAsText([chosen], scope.environment, { legend: [], title: 'Comprobante pendiente' }),
  );

  const action = await chooseStep<'descartar' | 'emitir'>('¿Qué hacemos con este?', [
    actionChoice('check', isDoubtful(chosen) ? 'Es otra venta, emitirla' : 'Emitirlo', 'emitir' as const),
    actionChoice('cross', 'Descartarlo', 'descartar' as const),
  ]);

  if (action === BACK) {
    return false;
  }

  await settle(flow);

  // Pudo haber cambiado desde que se mostró.
  const pending = (await scope.pendings.store.list()).find(({ id }) => id === chosen.id);

  if (!pending) {
    return false;
  }

  if (action === 'descartar') {
    await discard(flow, scope, pending);

    return false;
  }

  return emitPendings(flow, scope, [pending], { otherSale: isDoubtful(pending) ? pending : undefined });
}

/** La lista, hasta que no queda ninguno, se emite algo o se vuelve. */
export async function runPendingsFlow(options: GlobalCliOptions, watch: PendingWatch): Promise<void> {
  const flow: Flow = { options, watch };

  for (;;) {
    const scope = openPendingScope(options);
    const found = await scope.pendings.store.list();

    await scope.pendings.writeNotices();

    if (found.length === 0) {
      return;
    }

    writeTerminalOutput(listPanel(scope, found, await otherEnvironmentNotices(scope)));

    // Los que hay que revisar se emiten de a uno.
    const sendable = found.filter(({ estado }) => estado !== 'a-revisar');
    const all = sendable.length > 0 ? [actionChoice('check', 'Emitir todos', EMIT_ALL), new Separator(' ')] : [];
    const choice = await chooseStep<string>(
      '¿Qué hacemos con los pendientes?',
      [...all, ...found.map((pending) => ({ name: optionName(pending), value: pending.id }))],
      undefined,
      fitPageSize(found.length + all.length),
    );

    if (choice === BACK) {
      return;
    }

    if (choice !== EMIT_ALL) {
      const chosen = found.find(({ id }) => id === choice);

      if (chosen && (await showPending(flow, scope, chosen))) {
        return;
      }

      continue;
    }

    await settle(flow);

    const ids = new Set(sendable.map(({ id }) => id));
    const now = await scope.pendings.store.list();
    const toSend = now.filter(({ estado, id }) => ids.has(id) && estado !== 'a-revisar');
    const left = now.filter(({ estado }) => estado === 'a-revisar').length;

    if (toSend.length > 0 && (await emitPendings(flow, scope, toSend, { left }))) {
      return;
    }
  }
}
