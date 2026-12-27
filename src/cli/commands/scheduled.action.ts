import type { Command } from 'commander';

import { findRequestedPendings } from '../../modules/pending/pending-discard';
import type { StoredPending } from '../../modules/pending/pending-store';
import {
  cancelConfirmationError,
  formatCancelledAsText,
  formatCancelQuestionAsText,
  formatNothingScheduledAsText,
  formatScheduledAsText,
  formatScheduledDetailAsText,
  notCancellableError,
  runFailureNotices,
  type ScheduledIn,
  serializeScheduled,
  unknownScheduledError,
} from '../../modules/pending/scheduled.presenter';
import { followingOf } from '../../modules/pending/scheduled-series';
import { runsAlone } from '../../modules/scheduled-task/scheduled-task';
import { aloneText, lastRunNotices, taskNotices } from '../../modules/scheduled-task/scheduled-task.presenter';
import { readTaskMemory } from '../../services/files/task-run-files';
import { writeTerminalJson, writeTerminalOutput } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { continueWithIssuer } from '../config-service';
import { confirmUnless } from '../confirm-below';
import { isInteractiveTerminal } from '../interactive-terminal';
import { resolveOutputJson } from '../output-json';
import { certificateNotices } from '../schedule';
import { currentScheduledTask, taskFolder } from '../scheduled-task';

import { writePendingNotices } from './pending.command.shared';
import { type OpenScope, openScopes, readScope, readScopes } from './scheduled.command.shared';

/* `arcli programadas`, `ver` y `cancelar`: lo guardado en esta computadora. No consultan ARCA. `correr`, en scheduled-run.action.ts. */

export async function listScheduled(command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const all: ScheduledIn[] = [];
  const { failed, read } = await readScopes(openScopes(command), (store) => store.listScheduled());
  const status = currentScheduledTask().status();
  const memory = readTaskMemory(taskFolder());
  const alone = aloneText(status, memory?.ultimaVez);
  const notices = [...taskNotices(status), ...lastRunNotices(status, memory), ...failed.flatMap(runFailureNotices)];

  for (const { found, scope } of read) {
    if (found.length === 0) {
      continue;
    }

    // Los comandos de los textos llevan el CUIT de este.
    continueWithIssuer(scope.issuer.cuit);
    all.push(...found.map((pending) => ({ environment: scope.environment, issuer: scope.issuer, pending })));
    notices.push(...firstCertificateNotices(found, scope));

    if (!json) {
      writeTerminalOutput(formatScheduledAsText(found, scope, alone));
    }
  }

  if (json) {
    writeTerminalJson({ programadas: all.map(serializeScheduled), salenSolas: runsAlone(status), avisos: notices });
  } else {
    if (all.length === 0) {
      writeTerminalOutput(formatNothingScheduledAsText(alone));
    }

    writePendingNotices(notices);
  }
}

/** Una vez por certificado: el de A, B y C, y el de exportación si es otro. */
function firstCertificateNotices(found: readonly StoredPending[], { environment }: OpenScope): readonly string[] {
  const scheduled = found.filter(({ estado }) => estado === 'programado');
  const services = [...new Set(scheduled.map(({ servicio }) => servicio))];

  return services.flatMap((service) => {
    const [first] = scheduled
      .filter(({ servicio }) => servicio === service)
      .flatMap((pending) => certificateNotices(environment, pending));

    return first ?? [];
  });
}

interface FoundScheduled {
  /** Las bases que no se pudieron leer. */
  readonly notices: readonly string[];
  readonly scheduled: OpenScope & ScheduledIn;
}

/** El de ese id, en cualquiera de los CUIT y entornos. */
async function findScheduled(command: Command, typed: string): Promise<FoundScheduled> {
  const { failed, read } = await readScopes(openScopes(command), async (store) => {
    const { requested } = await findRequestedPendings(
      {
        findByStart: async (start) =>
          (await store.findByStart(start)).filter(({ contexto }) => contexto?.programada !== undefined),
      },
      [typed],
    );

    return requested;
  });
  const found = read.flatMap(({ found: requested, scope }) =>
    requested.filter((item) => item.reason !== 'no-existe').map((item) => ({ item, scope })),
  );
  const [first, another] = found;
  const notices = failed.flatMap(runFailureNotices);

  if (!first || another || !('pending' in first.item)) {
    throw unknownScheduledError(typed, first !== undefined, notices);
  }

  const scheduled = { ...first.scope, pending: first.item.pending };

  continueWithIssuer(scheduled.issuer.cuit);

  return { notices, scheduled };
}

export async function viewScheduled(id: string, command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const { notices, scheduled } = await findScheduled(command, id);

  writeCommandOutput(json, {
    json: () => ({ ...serializeScheduled(scheduled), datos: scheduled.pending.entrada ?? null, avisos: notices }),
    text: () => formatScheduledDetailAsText(scheduled),
  });

  if (!json) {
    writePendingNotices(notices);
  }
}

export async function cancelScheduled(id: string, confirmed: boolean, command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const { notices, scheduled } = await findScheduled(command, id);
  const { pending, pendings } = scheduled;
  const notCancellable = async (now: StoredPending) =>
    notCancellableError({ ...scheduled, pending: now }, await followingOf(now, pendings.store));

  if (pending.estado !== 'programado') {
    throw await notCancellable(pending);
  }

  await confirmUnless(
    { canAsk: !json && isInteractiveTerminal(), confirmed },
    formatCancelQuestionAsText(scheduled),
    '¿Lo cancelamos?',
    'Sí, cancelarlo',
    'No, dejarlo programado',
    cancelConfirmationError,
  );

  const { estado, hallazgo, motivo } = pending;
  // Solo si sigue programado: si mientras tanto le tocó, ya pasó a la cola.
  const outcome = await readScope(scheduled, (store) =>
    store.record(pending, { hecho: 'descartado', visto: { estado, hallazgo, motivo } }),
  );

  if (outcome.kind !== 'done') {
    throw outcome.kind === 'not-found' ? unknownScheduledError(id, false) : await notCancellable(outcome.pending);
  }

  const cancelled = { ...scheduled, pending: outcome.pending };

  writeCommandOutput(json, {
    json: () => ({ ...serializeScheduled(cancelled), avisos: notices }),
    text: () => formatCancelledAsText(cancelled),
  });

  if (!json) {
    writePendingNotices(notices);
  }

  await pendings.writeNotices();
}
