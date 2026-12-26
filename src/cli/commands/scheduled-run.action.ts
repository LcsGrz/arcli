import type { Command } from 'commander';

import { issuerFlagReplacer } from '../../lib/shell/issuer-flag';
import type { EmissionInterruption } from '../../modules/emission/emission-interruption';
import type { EmissionOutcome } from '../../modules/emission/emission-outcome';
import {
  retryClientNotices,
  retryLocalSaves,
  retryNotShownNotices,
  type RetryReport,
} from '../../modules/pending/pending-retry.presenter';
import type { RetryResult } from '../../modules/pending/pending-retry.types';
import { notEmitted } from '../../modules/pending/pending-retry-results';
import type { StoredPending } from '../../modules/pending/pending-store';
import { dueScheduled, hasPricesOfTheDay, recordNotSent, releaseScheduled } from '../../modules/pending/scheduled';
import {
  formatNothingDueAsText,
  isRunComplete,
  leftInQueueNotices,
  runFailureNotices,
  runHasRejection,
  scheduledNotEmittedError,
  type ScheduledRun,
  scheduledRunTitle,
  serializeScheduledRuns,
} from '../../modules/pending/scheduled.presenter';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalJson, writeTerminalOutput } from '../../ui';
import { loadArcaRuntime } from '../arca-runtime';
import { continueWithIssuer } from '../config-service';
import { guardEmission } from '../interruption';
import { openLocalItems } from '../local-clients';
import { LOCAL_RECORDS_WAITING_TEXT, writeLocalSaveNoticesAfterJson } from '../local-records';
import { resolveOutputJson } from '../output-json';
import { createProgress } from '../progress';

import { REJECTED_EXIT_CODE } from './billing.command.shared';
import { writePendingNotices } from './pending.command.shared';
import {
  createRetryGateways,
  recordEmitted,
  runRetry,
  withSaveWarnings,
  writeRetryReport,
} from './pending-retry.command.shared';
import { type OpenScope, openScopes, readScope } from './scheduled.command.shared';

/*
 * `arcli programadas correr`: emite los que tocan hoy, sin preguntar. Cada CUIT, entorno y servicio va por separado: si
 * uno no se puede usar, los suyos siguen programados y los demás salen igual.
 */

interface DueGroup {
  readonly due: readonly StoredPending[];
  readonly scope: OpenScope;
}

const reportsOf = (results: readonly RetryResult[]): RetryReport[] =>
  results.map((result) => ({ kind: 'reintentado', result }));

/** Los que tocan hoy, y cuándo es el próximo. Los que no se pueden leer no frenan a los demás. */
async function findDue(command: Command) {
  const groups: DueGroup[] = [];
  const failed: ScheduledRun[] = [];
  const next: string[] = [];

  for (const scope of openScopes(command)) {
    try {
      const scheduled = await readScope(scope, (store) => store.listScheduled());
      const due = dueScheduled(scheduled, systemClock.now());

      next.push(
        ...scheduled.flatMap((pending) =>
          pending.estado === 'programado' && !due.includes(pending) ? (pending.contexto?.programada?.para ?? []) : [],
        ),
      );
      groups.push(
        ...(['wsfe', 'wsfex'] as const)
          .map((service) => ({ due: due.filter(({ servicio }) => servicio === service), scope }))
          .filter((group) => group.due.length > 0),
      );
    } catch (error) {
      failed.push({ ...scope, failure: { error }, notices: [], reports: [] });
    }
  }

  return { failed, groups, next: next.sort()[0] };
}

/** Lo que hace falta para emitirlos. Si algo falta (el certificado vencido, los ítems), falla antes de sacar ninguno. */
async function prepare({ due, scope }: DueGroup) {
  continueWithIssuer(scope.issuer.cuit);

  const runtime = loadArcaRuntime({ [scope.environment]: true });

  createRetryGateways(runtime, due);

  return { items: due.some(hasPricesOfTheDay) ? await openLocalItems(runtime.config).store.list() : [], runtime };
}

async function emitGroup(
  group: DueGroup,
  { interruption, onWaiting }: { readonly interruption: EmissionInterruption; readonly onWaiting: () => void },
): Promise<{ readonly error?: unknown; readonly run: ScheduledRun }> {
  const { due, scope } = group;
  const { store } = scope.pendings;
  let ready: Awaited<ReturnType<typeof prepare>>;

  try {
    ready = await prepare(group);
  } catch (error) {
    return { run: { ...scope, failure: { count: due.length, error }, notices: [], reports: [] } };
  }

  const { items, runtime } = ready;
  const notices: string[] = [];
  const results = new Map<string, RetryResult>();
  const toSend: StoredPending[] = [];

  for (const pending of due) {
    const released = await releaseScheduled(pending, { items, now: systemClock.now(), store });

    if ('result' in released) {
      results.set(pending.id, released.result);
    } else {
      notices.push(...released.notices);
      toSend.push(released.toSend);
    }
  }

  const sent =
    toSend.length === 0
      ? { results: [] }
      : await runRetry(interruption, {
          chooseDate: () => Promise.resolve(undefined),
          confirm: () => Promise.resolve(true),
          onWaiting,
          pendings: toSend,
          runtime,
          store,
        });

  // Antes de mostrarlos: si algo falla después, el aviso dice qué se emitió.
  recordEmitted(sent.results);
  await recordNotSent(sent.results, store);
  sent.results.forEach((result) => results.set(result.pending.id, result));

  return {
    ...('error' in sent ? { error: sent.error } : {}),
    run: { ...scope, notices, reports: reportsOf(due.flatMap(({ id }) => results.get(id) ?? [])) },
  };
}

/** Los comandos de los textos de cada uno llevan su CUIT, no el del último. */
function withOwnIssuer<T extends object>({ issuer }: ScheduledRun, value: T): T {
  continueWithIssuer(issuer.cuit);

  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- es el mismo valor: solo cambian los textos
  return JSON.parse(JSON.stringify(value, issuerFlagReplacer)) as T;
}

async function deliver(runs: readonly ScheduledRun[], next: string | undefined, json: boolean): Promise<void> {
  if (json) {
    const shown = runs.map((run) => {
      const reports = run.reports.map((report) =>
        report.kind === 'reintentado' ? { ...report, result: withSaveWarnings(report.result) } : report,
      );

      return {
        ...run,
        notices: [
          ...runFailureNotices(run),
          ...run.notices,
          ...retryNotShownNotices(reports, run.environment),
          ...retryClientNotices(reports),
          ...leftInQueueNotices(reports, run.environment),
        ],
        reports,
      };
    });

    writeTerminalJson(serializeScheduledRuns(shown, withOwnIssuer));

    for (const { environment, issuer, reports } of runs) {
      continueWithIssuer(issuer.cuit);
      await writeLocalSaveNoticesAfterJson(retryLocalSaves(resultsOf(reports), environment));
    }
  } else if (runs.length === 0) {
    writeTerminalOutput(formatNothingDueAsText(next));
  } else {
    for (const run of runs) {
      continueWithIssuer(run.issuer.cuit);

      if (run.failure) {
        writePendingNotices(runFailureNotices(run));
      } else {
        writeRetryReport(run.reports, run.environment, {
          notices: [...run.notices, ...leftInQueueNotices(run.reports, run.environment)],
          title: scheduledRunTitle(run),
        });
      }
    }
  }

  if (isRunComplete(runs)) {
    return;
  }

  const exitCode = runHasRejection(runs) ? REJECTED_EXIT_CODE : 1;

  // En texto ya se dijo qué pasó con cada uno.
  if (json) {
    throw scheduledNotEmittedError(exitCode);
  }

  process.exitCode = exitCode;
}

const resultsOf = (reports: readonly RetryReport[]) =>
  reports.flatMap((report) => (report.kind === 'reintentado' ? [report.result] : []));

export async function runScheduled(command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const { failed, groups, next } = await findDue(command);
  const writeNotices = async () => {
    for (const { pendings } of new Set(groups.map(({ scope }) => scope))) {
      await pendings.writeNotices();
    }
  };

  if (groups.length === 0) {
    await deliver(failed, next, json);

    return;
  }

  const progress = createProgress(json);

  async function emitAll(interruption: EmissionInterruption): Promise<EmissionOutcome<ScheduledRun>> {
    const runs: ScheduledRun[] = [...failed];
    let cut: { readonly error: unknown } | undefined;

    for (const group of groups) {
      // Cortado: los que faltan siguen programados.
      if (cut || interruption.shouldStop?.()) {
        const reports = reportsOf(group.due.map((pending) => notEmitted('cancelado', pending)));

        runs.push({ ...group.scope, notices: [], reports });
        continue;
      }

      const { run, ...rest } = await emitGroup(group, {
        interruption,
        onWaiting: () => progress.show(LOCAL_RECORDS_WAITING_TEXT),
      });

      runs.push(run);
      cut = 'error' in rest ? { error: rest.error } : undefined;
    }

    return cut ? { error: cut.error, results: runs } : { results: runs };
  }

  try {
    progress.show('Emitiendo los comprobantes programados en ARCA...');
    await guardEmission<ScheduledRun>({ json, onCut: progress.stop }, emitAll, async ({ results }) => {
      progress.stop();

      try {
        await deliver(results, next, json);
      } finally {
        await writeNotices();
      }
    });
  } finally {
    progress.stop();
  }
}
