import type { Command } from 'commander';

import {
  type DiscardOptions,
  discardPending,
  type DiscardResult,
  findRequestedPendings,
  needsArca,
  type RequestedPending,
} from '../../modules/pending/pending-discard';
import { pendingsFile } from '../../modules/pending/pendings.export';
import {
  discardConfirmationError,
  discardNotices,
  type DiscardReport,
  formatPendingsAsText,
  notDiscardedError,
  repeatedIdsNotice,
  serializeDiscards,
  serializePendings,
} from '../../modules/pending/pendings.presenter';
import { createLocalRecorder } from '../../modules/vouchers/voucher-record-saving';
import { withCancellableQueries } from '../../services/arca/query-cancellation';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalJson } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { exportWriter, formatExportedList, leftoverNotices } from '../export-file';
import type { ExportOptions } from '../export-options';
import { isInteractiveTerminal } from '../interactive-terminal';
import { openLocalVoucherRecords, writeLocalDataNoticesAfterJson } from '../local-records';
import { queryWithSpinner } from '../spinner';

import {
  askToDiscard,
  createDiscardGateways,
  createPendingsContext,
  NOT_NEEDED,
  otherEnvironmentNotices,
  PENDINGS_NOUN,
  QUERYING_NUMBER,
  readPendings,
  resolvePendingsRuntime,
  writeDiscardResult,
  writePendingNotices,
} from './pending.command.shared';

/*
 * `arcli pendientes` y `arcli pendientes descartar`: la cola de esta computadora. La lista no va a ARCA; descartar
 * consulta el número de cada uno y decide en src/modules/pending/pending-discard.ts. `reintentar`, en
 * pending-retry.action.ts.
 */

export async function listPendings(options: ExportOptions, command: Command): Promise<void> {
  const exporting = exportWriter(options);
  const context = createPendingsContext(command);
  const { environment, json, pendings } = context;
  const found = await readPendings(context, (store) => store.list());
  const notices = await otherEnvironmentNotices(context);
  const file = exporting(pendingsFile(found, environment, notices));

  writeCommandOutput(json, {
    json: () => serializePendings(found, environment, notices),
    text: () =>
      file ? formatExportedList(file.path, found.length, PENDINGS_NOUN) : formatPendingsAsText(found, environment),
  });

  if (!json) {
    writePendingNotices(notices);
  }

  await writeLocalDataNoticesAfterJson(leftoverNotices(file?.leftovers));
  await pendings.writeNotices();
}

/** Lo que consulta en ARCA. Con el certificado o la config mal, falla antes de tocar un pendiente. */
function openArca(command: Command, requested: readonly RequestedPending[], json: boolean) {
  const services = new Set(
    requested.flatMap((item) => ('pending' in item && needsArca(item.pending) ? [item.pending.servicio] : [])),
  );

  if (services.size === 0) {
    return { gateways: { exportHistory: NOT_NEEDED, history: NOT_NEEDED }, warnings: [] };
  }

  const { runtime, warnings } = resolvePendingsRuntime(command, services);

  return {
    gateways: createDiscardGateways(runtime, services, (run) => queryWithSpinner(json ? null : QUERYING_NUMBER, run)),
    warnings,
  };
}

export async function discardPendings(ids: readonly string[], confirmed: boolean, command: Command): Promise<void> {
  const context = createPendingsContext(command);
  const { config, cuit, environment, json, pendings } = context;

  if (!confirmed && (json || !isInteractiveTerminal())) {
    throw discardConfirmationError();
  }

  const { repeated, requested } = await readPendings(context, (store) => findRequestedPendings(store, ids));
  const { gateways, warnings } = openArca(command, requested, json);
  const options: DiscardOptions = {
    ...gateways,
    ask: confirmed ? undefined : askToDiscard,
    cancellable: (signal, run) => withCancellableQueries(signal, run, { login: true }),
    clock: systemClock,
    emisor: config.emisor,
    recorder: createLocalRecorder(openLocalVoucherRecords({ config, cuit, environment })),
    store: pendings.store,
  };
  const reports: DiscardReport[] = [];
  let isStopped = false;

  if (!json) {
    writePendingNotices(repeatedIdsNotice(repeated));
  }

  for (const item of requested) {
    const result: DiscardResult = isStopped
      ? { kind: 'sin-descartar', reason: 'cancelado' }
      : 'pending' in item
        ? await discardPending(item.pending, options)
        : { kind: 'sin-descartar', reason: item.reason };
    const report = { environment, requested: item, result };

    isStopped ||= result.kind === 'sin-descartar' && result.stopped === true;
    reports.push(report);

    if (!json) {
      writeDiscardResult(report);
    }
  }

  if (json) {
    writeTerminalJson(
      serializeDiscards(reports, environment, [
        ...warnings,
        ...repeatedIdsNotice(repeated),
        ...reports.flatMap((report) => discardNotices(report)),
      ]),
    );
  }

  await pendings.writeNotices();

  if (reports.every(({ result }) => result.kind !== 'sin-descartar')) {
    return;
  }

  // En texto ya se dijo qué pasó con cada uno: otro panel de error lo repetiría.
  if (json) {
    throw notDiscardedError(reports);
  }

  process.exitCode = 1;
}
