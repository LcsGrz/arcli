import { Separator } from '@inquirer/core';

import { asQuery } from '../../lib/errors/query-error';
import { BACK } from '../../modules/interactive/wizard';
import { discardCommand, retryCommand } from '../../modules/pending/pending-commands';
import { discardPending, needsArca } from '../../modules/pending/pending-discard';
import { leftForReviewNotice, withFollowing } from '../../modules/pending/pending-retry.presenter';
import type { RetryResult } from '../../modules/pending/pending-retry.types';
import type { StoredPending } from '../../modules/pending/pending-store';
import { isDoubtful } from '../../modules/pending/pending-transitions';
import { pendingsFile } from '../../modules/pending/pendings.export';
import { formatPendingsAsText, joinParts, shortLabel, totalLabel } from '../../modules/pending/pendings.presenter';
import { createLocalRecorder } from '../../modules/vouchers/voucher-record-saving';
import { withCancellableQueries } from '../../services/arca/query-cancellation';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, writeTerminalOutput } from '../../ui';
import {
  askToDiscard,
  createDiscardGateways,
  NOT_NEEDED,
  otherEnvironmentNotices,
  PENDINGS_NOUN,
  QUERYING_NUMBER,
  readPendings,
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
import { formatExportedList } from '../export-file';
import { LOCAL_RECORDS_WAITING_TEXT, openLocalVoucherRecords } from '../local-records';
import { promptCancellation } from '../prompt-cancellation';
import type { GlobalCliOptions } from '../types';

import { actionChoice } from './action-choice';
import { emitWaitingForArca, waitForArca } from './arca-wait';
import { exportFileFlow } from './export-file.flow';
import { loadScopeRuntime, openPendingScope, type PendingScope } from './pending-scope';
import type { PendingWatch } from './pending-watch';
import { chooseStep, fitPageSize, isPromptCancellation } from './prompts';
import { showingErrors } from './show-assistant-error';

/*
 * Los comprobantes pendientes en el asistente: la lista, ver uno, emitirlos, descartarlos y exportarlos. Hace lo mismo que
 * `arcli pendientes`, `reintentar` y `descartar`, con las mismas preguntas y los mismos textos.
 */

const EMIT_ALL = 'emitir-todos';
const EXPORT = 'exportar';

interface Flow {
  readonly options: GlobalCliOptions;
  readonly watch: PendingWatch;
}

/** Antes de tocar uno: que termine lo que se verifica al abrir, así no se consulta dos veces a la vez. */
async function settle({ watch }: Flow): Promise<void> {
  await waitForArca('Verificando en ARCA si se emitió...', () => watch.settled(), { pending: true });
  await watch.flush();
}

const listPendings = (scope: PendingScope) => readPendings(scope, (store) => store.list());

const tell = (text: string) => writeTerminalOutput(noticePanel(text, 'warning'));

const SCOPE_CHANGED = 'Cambió el entorno o el CUIT mientras mirabas la lista: no se mandó nada. Volvé a elegir.';

/** El perfil para consultar o mandar lo que se mostró; si ya no es ese, lo dice y no hay nada que hacer. */
function runtimeFor({ options }: Flow, scope: PendingScope) {
  const runtime = loadScopeRuntime(options, scope);

  if (!runtime) {
    tell(SCOPE_CHANGED);
  }

  return runtime;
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

/** Emite esos pendientes. Devuelve `false` si no se mandó porque se contestó que no o cambió el entorno: se vuelve a la lista. */
async function emitPendings(
  flow: Flow,
  scope: PendingScope,
  pendings: readonly StoredPending[],
  { left = 0, otherSale }: { readonly left?: number; readonly otherSale?: StoredPending },
): Promise<boolean> {
  const { environment } = scope;
  const runtime = runtimeFor(flow, scope);

  if (!runtime) {
    return false;
  }

  const asking = untilCancelled();
  let isDeclined = false;
  let known: readonly RetryResult[] = [];

  /** Sin confirmar no se dice que quedaron sin mandar; lo que resultó emitido se dice siempre. */
  async function deliver(results: readonly RetryResult[], isCancelled: boolean): Promise<void> {
    const shown = isCancelled ? results.filter(isIssued) : results;

    recordEmitted(shown);

    if (shown.length > 0) {
      writeRetryReport(
        await withFollowing(
          shown.map((result) => ({ kind: 'reintentado', result })),
          scope.pendings.store,
        ),
        environment,
        { notices: isCancelled ? [] : leftForReviewNotice(left, environment, 'asistente'), surface: 'asistente' },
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
async function discard(flow: Flow, scope: PendingScope, pending: StoredPending): Promise<void> {
  const { config, cuit, environment, pendings } = scope;
  let gateways = { exportHistory: NOT_NEEDED, history: NOT_NEEDED } as ReturnType<typeof createDiscardGateways>;

  if (needsArca(pending)) {
    const runtime = runtimeFor(flow, scope);

    if (!runtime) {
      return;
    }

    gateways = createDiscardGateways(runtime, new Set([pending.servicio]), asQuery);
  }

  const result = await discardPending(pending, {
    ...gateways,
    ask: askToDiscard,
    cancellable: (signal, run) => withCancellableQueries(signal, run),
    clock: systemClock,
    consulting: (consult) => waitForArca(QUERYING_NUMBER, (signal) => consult(once(signal)), { query: true }),
    emisor: config.emisor,
    recorder: createLocalRecorder(openLocalVoucherRecords({ config, cuit, environment })),
    store: pendings.store,
  });

  writeDiscardResult({ environment, requested: { pending }, result }, 'asistente');
  await pendings.writeNotices();

  if (result.kind === 'sin-descartar' && result.stopped) {
    throw promptCancellation();
  }
}

const once = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });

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
  const pending = (await listPendings(scope)).find(({ id }) => id === chosen.id);

  if (!pending) {
    return false;
  }

  if (action === 'descartar') {
    await discard(flow, scope, pending);

    return false;
  }

  // "Emitirlo" no es "Es otra venta": si mientras tanto pasó a estar para revisar, se mira antes.
  const needsReview = pending.estado === 'a-revisar' && (chosen.estado !== 'a-revisar' || isDoubtful(pending));

  if (needsReview && !isDoubtful(chosen)) {
    tell('Cambió mientras lo verificábamos: ahora está para revisar, así que no se mandó. Miralo antes de elegir.');

    return false;
  }

  return emitPendings(flow, scope, [pending], { otherSale: isDoubtful(pending) ? pending : undefined });
}

/** Los de la lista, como `arcli pendientes --exportar`. */
const exportPendings = (scope: PendingScope, pendings: readonly StoredPending[], notices: readonly string[]) =>
  exportFileFlow({
    command: `arcli pendientes --${scope.environment}`,
    config: scope.config,
    content: pendingsFile(pendings, scope.environment, notices),
    name: 'pendientes',
    text: (file) => formatExportedList(file, pendings.length, PENDINGS_NOUN),
  });

/** La lista, hasta que no queda ninguno, se emite algo o se vuelve. */
export async function runPendingsFlow(options: GlobalCliOptions, watch: PendingWatch): Promise<void> {
  const flow: Flow = { options, watch };

  for (;;) {
    // Lo que resultó emitido se dice (y se cierra) antes de armar la lista.
    await watch.flush();

    const scope = openPendingScope(options);
    const found = await listPendings(scope);

    await scope.pendings.writeNotices();

    if (found.length === 0) {
      return;
    }

    const notices = await otherEnvironmentNotices(scope);

    writeTerminalOutput(listPanel(scope, found, notices));

    // Los que hay que revisar se emiten de a uno.
    const sendable = found.filter(({ estado }) => estado !== 'a-revisar');
    const all = sendable.length > 0 ? [actionChoice('check', 'Emitir todos', EMIT_ALL), new Separator(' ')] : [];
    const exportChoice = [new Separator(' '), actionChoice('download', 'Exportar', EXPORT)];
    const choice = await chooseStep<string>(
      '¿Qué hacemos con los pendientes?',
      [...all, ...found.map((pending) => ({ name: optionName(pending), value: pending.id })), ...exportChoice],
      undefined,
      fitPageSize(found.length + all.length + exportChoice.length),
    );

    if (choice === BACK) {
      return;
    }

    if (choice === EXPORT) {
      await showingErrors(() => exportPendings(scope, found, notices));

      continue;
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
    const now = await listPendings(scope);
    const toSend = now.filter(({ estado, id }) => ids.has(id) && estado !== 'a-revisar');
    const left = now.filter(({ estado }) => estado === 'a-revisar').length;

    if (toSend.length > 0 && (await emitPendings(flow, scope, toSend, { left }))) {
      return;
    }
  }
}
