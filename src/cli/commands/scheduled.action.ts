import type { Command } from 'commander';

import {
  cancelConfirmationError,
  formatCancelledAsText,
  formatCancelQuestionAsText,
  formatNothingScheduledAsText,
  formatScheduledAsText,
  formatScheduledDetailAsText,
  notCancellableError,
  type ScheduledIn,
  serializeScheduled,
  unknownScheduledError,
} from '../../modules/pending/scheduled.presenter';
import { writeTerminalJson, writeTerminalOutput } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { continueWithIssuer } from '../config-service';
import { confirmUnless } from '../confirm-below';
import { isInteractiveTerminal } from '../interactive-terminal';
import { resolveOutputJson } from '../output-json';
import { certificateNotices } from '../schedule';

import { writePendingNotices } from './pending.command.shared';
import { type OpenScope, openScopes, readScope } from './scheduled.command.shared';

/* `arcli programadas`, `ver` y `cancelar`: lo guardado en esta computadora. No consultan ARCA. `correr`, en scheduled-run.action.ts. */

export async function listScheduled(command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const all: ScheduledIn[] = [];
  const notices: string[] = [];

  for (const scope of openScopes(command)) {
    const found = await readScope(scope, (store) => store.listScheduled());

    if (found.length === 0) {
      continue;
    }

    // Los comandos de los textos llevan el CUIT de este.
    continueWithIssuer(scope.issuer.cuit);
    all.push(...found.map((pending) => ({ environment: scope.environment, issuer: scope.issuer, pending })));
    notices.push(
      ...new Set(
        found
          .filter(({ estado }) => estado === 'programado')
          .flatMap((pending) => certificateNotices(scope.environment, pending))
          .slice(0, 1),
      ),
    );

    if (!json) {
      writeTerminalOutput(formatScheduledAsText(found, scope));
    }
  }

  if (json) {
    writeTerminalJson({ programadas: all.map(serializeScheduled), avisos: notices });
  } else if (all.length === 0) {
    writeTerminalOutput(formatNothingScheduledAsText());
  } else {
    writePendingNotices(notices);
  }
}

/** El de ese id, en cualquiera de los CUIT y entornos. */
async function findScheduled(command: Command, typed: string): Promise<OpenScope & ScheduledIn> {
  const start = typed.trim().toLowerCase();
  const found: Array<OpenScope & ScheduledIn> = [];

  for (const scope of start === '' ? [] : openScopes(command)) {
    const matches = await readScope(scope, (store) => store.findByStart(start));

    found.push(...matches.filter(({ contexto }) => contexto?.programada).map((pending) => ({ ...scope, pending })));
  }

  const [scheduled, another] = found;

  if (!scheduled || another) {
    throw unknownScheduledError(typed, another !== undefined);
  }

  continueWithIssuer(scheduled.issuer.cuit);

  return scheduled;
}

export async function viewScheduled(id: string, command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const scheduled = await findScheduled(command, id);

  writeCommandOutput(json, {
    json: () => ({ ...serializeScheduled(scheduled), datos: scheduled.pending.entrada ?? null }),
    text: () => formatScheduledDetailAsText(scheduled),
  });
}

export async function cancelScheduled(id: string, confirmed: boolean, command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const scheduled = await findScheduled(command, id);
  const { pending, pendings } = scheduled;

  if (pending.estado !== 'programado') {
    throw notCancellableError(scheduled);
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
    throw outcome.kind === 'not-found'
      ? unknownScheduledError(id, false)
      : notCancellableError({ ...scheduled, pending: outcome.pending });
  }

  const cancelled = { ...scheduled, pending: outcome.pending };

  writeCommandOutput(json, {
    json: () => serializeScheduled(cancelled),
    text: () => formatCancelledAsText(cancelled),
  });
  await pendings.writeNotices();
}
