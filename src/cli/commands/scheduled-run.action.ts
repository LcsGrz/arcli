import type { Command } from 'commander';

import { AppError } from '../../lib/errors/app-error';
import { issuerFlagReplacer } from '../../lib/shell/issuer-flag';
import type { EmissionInterruption } from '../../modules/emission/emission-interruption';
import type { EmissionOutcome } from '../../modules/emission/emission-outcome';
import {
  resultsOf,
  retryLeftUndoneNotices,
  retryLocalSaves,
  retryNotShownNotices,
  type RetryReport,
  withFollowing,
} from '../../modules/pending/pending-retry.presenter';
import type { RetryResult } from '../../modules/pending/pending-retry.types';
import { notEmitted } from '../../modules/pending/pending-retry-results';
import type { StoredPending } from '../../modules/pending/pending-store';
import {
  aboutToRun,
  dueScheduled,
  hasPricesOfTheDay,
  leftBefore,
  prepareScheduled,
  releasingStore,
  settleNotSent,
} from '../../modules/pending/scheduled';
import {
  formatNothingDueAsText,
  isRunComplete,
  leftBeforeNotices,
  leftInQueueNotices,
  runFailureNotices,
  runHasRejection,
  SCHEDULED_RUN_TITLE,
  scheduledNotEmittedError,
  type ScheduledRun,
  serializeScheduledRuns,
} from '../../modules/pending/scheduled.presenter';
import { isTooEarlyForTask } from '../../modules/scheduled-task/task-hours';
import { waitForConnection } from '../../services/arca/connection';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalJson, writeTerminalOutput } from '../../ui';
import { loadArcaRuntime } from '../arca-runtime';
import { continueWithIssuer } from '../config-service';
import { getGlobalOptions } from '../global-options';
import { guardEmission, isCutting } from '../interruption';
import { openLocalItems } from '../local-clients';
import { LOCAL_RECORDS_WAITING_TEXT, writeLocalSaveNoticesAfterJson } from '../local-records';
import { resolveOutputJson } from '../output-json';
import { createProgress } from '../progress';
import { openTaskRun, type TaskRun } from '../scheduled-task-run';

import { REJECTED_EXIT_CODE } from './billing.command.shared';
import { writePendingNotices } from './pending.command.shared';
import {
  createRetryGateways,
  recordEmitted,
  runRetry,
  withSaveWarnings,
  writeRetryReport,
} from './pending-retry.command.shared';
import { type OpenScope, openScopes, readScopes } from './scheduled.command.shared';
import { sendScheduledEmails, type SentRun } from './scheduled-email';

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

/**
 * Los que tocan hoy, los de antes sin resolver y cuándo es el próximo. Los que no se pueden leer no frenan a los demás.
 * Los que pasaron su último día quedan en la cola, para que los decida la persona: va aparte y primero, porque no se
 * mandan y no hacen falta el certificado ni la conexión, y si faltan no pueden dejarlos esperando para siempre.
 */
async function findDue(command: Command) {
  const groups: DueGroup[] = [];
  const late: ScheduledRun[] = [];
  const next: string[] = [];
  const { failed, read } = await readScopes(openScopes(getGlobalOptions(command)), (store) => store.listScheduled());
  const earlier: ScheduledRun[] = [...failed];

  for (const { found, scope } of read) {
    const left = leftBefore(found);
    const { results, scheduled } = await leaveLate(found, scope);
    const now = systemClock.now();
    const due = dueScheduled(scheduled, now);
    const onTime = aboutToRun(scheduled, now);

    next.push(
      ...scheduled.flatMap((pending) =>
        pending.estado === 'programado' && !due.includes(pending) ? (pending.contexto?.programada?.para ?? []) : [],
      ),
    );
    groups.push(
      ...(['wsfe', 'wsfex'] as const)
        .map((service) => ({ due: onTime.filter(({ servicio }) => servicio === service), scope }))
        .filter((group) => group.due.length > 0),
    );

    if (results.length > 0) {
      late.push({ ...scope, notices: [], reports: reportsOf(results) });
    }

    if (left.length > 0) {
      earlier.push({ ...scope, left, notices: [], reports: [] });
    }
  }

  return { earlier, groups, late, next: next.sort()[0], scopes: read.map(({ scope }) => scope) };
}

/**
 * Deja en la cola los que pasaron su último día. Uno que se repite deja programado el del mes que sigue, que también puede
 * haber pasado: se vuelve a mirar hasta que no quede ninguno. `scheduled` son los que hay al terminar.
 */
async function leaveLate(
  found: readonly StoredPending[],
  { pendings: { store } }: OpenScope,
): Promise<{ readonly results: readonly RetryResult[]; readonly scheduled: readonly StoredPending[] }> {
  const results: RetryResult[] = [];
  const tried = new Set<string>();

  for (let scheduled = found; ;) {
    const now = systemClock.now();
    const onTime = aboutToRun(scheduled, now);
    // Uno que no se pudo cambiar no se prueba de nuevo.
    const tooLate = dueScheduled(scheduled, now).filter(
      (pending) => !onTime.includes(pending) && !tried.has(pending.id),
    );

    if (tooLate.length === 0) {
      return { results, scheduled };
    }

    for (const pending of tooLate) {
      const prepared = await prepareScheduled(pending, { items: [], now, store });

      tried.add(pending.id);
      results.push(...('result' in prepared ? [prepared.result] : []));
    }

    // Si no se puede releer, el que sigue se ve en la próxima vuelta.
    scheduled = await store.listScheduled().catch(() => scheduled);
  }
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
): Promise<{ readonly error?: unknown; readonly run: SentRun }> {
  const { due, scope } = group;
  const { store } = scope.pendings;
  let ready: Awaited<ReturnType<typeof prepare>>;

  try {
    ready = await prepare(group);
  } catch (error) {
    return { run: { ...scope, failure: { count: due.length, error }, notices: [], reports: [] } };
  }

  const { items, runtime } = ready;
  const results = new Map<string, RetryResult>();
  const toSend = [];

  for (const pending of due) {
    const prepared = await prepareScheduled(pending, { items, now: systemClock.now(), store });

    if ('result' in prepared) {
      results.set(pending.id, prepared.result);
    } else {
      toSend.push(prepared);
    }
  }

  // Cada uno sale de los programados recién cuando se lo manda.
  const releasing = releasingStore(store, toSend);
  const sent =
    toSend.length === 0
      ? { results: [] }
      : await runRetry(interruption, {
          chooseDate: () => Promise.resolve(undefined),
          confirm: () => Promise.resolve(true),
          isScheduledRun: true,
          onWaiting,
          pendings: toSend.map((prepared) => prepared.toSend),
          runtime,
          store: releasing.store,
        });

  // Antes de mostrarlos: si algo falla después, el aviso dice qué se emitió.
  recordEmitted(sent.results);
  (await settleNotSent(sent.results, releasing)).forEach((result) => results.set(result.pending.id, result));

  return {
    ...('error' in sent ? { error: sent.error } : {}),
    run: {
      ...scope,
      config: runtime.config,
      // El precio de hoy, solo de los que se mandaron o quedaron con él.
      notices: toSend.flatMap(({ notices, scheduled }) => (releasing.stillScheduled(scheduled.id) ? [] : notices)),
      reports: reportsOf(due.flatMap(({ id }) => results.get(id) ?? [])),
    },
  };
}

/** Lo de un CUIT que no se pudo usar, y lo que le quedó de otros días. */
const earlierNotices = (run: ScheduledRun) => [...runFailureNotices(run), ...leftBeforeNotices(run)];

/** Los comandos de los textos de cada uno, y el `emisor` de lo emitido, llevan su CUIT y no el del último. */
function withOwnIssuer<T extends object>({ issuer }: ScheduledRun, part: () => T): T {
  continueWithIssuer(issuer.cuit);

  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- es el mismo valor: solo cambian los textos
  return JSON.parse(JSON.stringify(part(), issuerFlagReplacer)) as T;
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
          ...earlierNotices(run),
          ...run.notices,
          ...retryNotShownNotices(reports, run.environment),
          ...retryLeftUndoneNotices(reports, run.environment),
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
  } else {
    if (runs.every(({ failure, reports }) => !failure && reports.length === 0)) {
      writeTerminalOutput(formatNothingDueAsText(next));
    }

    for (const run of runs) {
      continueWithIssuer(run.issuer.cuit);

      if (run.failure || run.left) {
        writePendingNotices(earlierNotices(run));
      } else {
        writeRetryReport(run.reports, run.environment, {
          notices: [...run.notices, ...leftInQueueNotices(run.reports, run.environment)],
          title: SCHEDULED_RUN_TITLE,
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

export async function runScheduled(command: Command): Promise<void> {
  const task = openTaskRun();

  // Ni lee lo guardado: la vuelta que sigue es en una hora. A mano, sale a cualquier hora.
  if (task && isTooEarlyForTask(systemClock.now())) {
    return;
  }

  try {
    await runDue(command, task);
  } catch (error) {
    await task?.failed(error);
    throw error;
  }
}

/** Sin conexión no se toca ninguno: siguen programados, y la tarea vuelve a probar en una hora. */
const withoutConnection = (groups: readonly DueGroup[]): ScheduledRun[] =>
  groups.map(({ due, scope }) => ({
    ...scope,
    failure: {
      count: due.length,
      error: new AppError('No hay conexión con ARCA.', { code: 'ARCA_UNAVAILABLE' }),
    },
    notices: [],
    reports: [],
  }));

/** Testing y producción son servidores distintos: el que no contesta no frena a los del otro. */
async function splitByConnection(groups: readonly DueGroup[]) {
  const environments = [...new Set(groups.map(({ scope }) => scope.environment))];
  const reached = new Set(
    (
      await Promise.all(
        environments.map(async (environment) => ((await waitForConnection(environment)) ? [environment] : [])),
      )
    ).flat(),
  );
  const isReached = ({ scope }: DueGroup) => reached.has(scope.environment);

  return { offline: groups.filter((group) => !isReached(group)), online: groups.filter(isReached) };
}

async function runDue(command: Command, task: TaskRun | undefined): Promise<void> {
  const json = resolveOutputJson(command);
  const { earlier, groups, late, next, scopes } = await findDue(command);
  const finish = async (hasSent: boolean) => {
    for (const { pendings } of scopes) {
      await pendings.writeNotices();

      if (hasSent && !isCutting()) {
        await pendings.cleanUp();
      }
    }
  };

  /** Al final: el que sigue pudo salir en esta misma vuelta, y ya es otro. */
  const followed = <T extends ScheduledRun>(found: readonly T[]): Promise<readonly T[]> =>
    Promise.all(
      found.map(async (run) => {
        const scope = scopes.find(
          ({ environment, issuer }) => environment === run.environment && issuer.cuit === run.issuer.cuit,
        );

        return scope ? { ...run, reports: await withFollowing(run.reports, scope.pendings.store) } : run;
      }),
    );
  const report = async (runs: readonly ScheduledRun[]) => {
    await task?.done(runs, withOwnIssuer);
    await deliver(runs, next, json);
  };

  const { offline, online } = task ? await splitByConnection(groups) : { offline: [], online: groups };
  const notSent = [...earlier, ...late, ...withoutConnection(offline)];

  if (online.length === 0) {
    await report(await followed(notSent));

    if (late.length > 0) {
      await finish(false);
    }

    return;
  }

  const progress = createProgress(json);

  async function emitAll(interruption: EmissionInterruption): Promise<EmissionOutcome<SentRun>> {
    const runs: SentRun[] = [...notSent];
    let cut: { readonly error: unknown } | undefined;

    for (const group of online) {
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
    await guardEmission<SentRun>({ json, onCut: progress.stop }, emitAll, async ({ results }, interruption) => {
      progress.stop();

      try {
        const runs = await followed(results);

        // Mandar puede tardar: si se corta ahí, lo emitido ya quedó en el registro.
        task?.issued(runs, withOwnIssuer);
        await report(await sendScheduledEmails(runs, interruption));
      } finally {
        await finish(results.some(({ reports }) => resultsOf(reports).some(({ kind }) => kind !== 'sin-emitir')));
      }
    });
  } finally {
    progress.stop();
  }
}
