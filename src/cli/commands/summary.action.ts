import type { Command } from 'commander';

import { confirmationRange } from '../../modules/billed-summary/billed-summary.period';
import { serializeSummary } from '../../modules/billed-summary/billed-summary.presenter';
import { resolveCuit } from '../../modules/config/arca-profile';
import { systemClock } from '../../services/time/system-clock';
import { createArcaQuery, createExportQuery, withQuerySpinner, writeQueryOutput } from '../arca-query';
import { type CliLocalRuntime, loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions } from '../global-options';
import { isInteractiveTerminal } from '../interactive-terminal';
import { formatSummaryAsText } from '../summary-output';
import { askImportConfirmation, openSummaryPorts, readSummary } from '../summary-run';
import { waitingSpinner } from '../voucher-query';

export interface SummaryOptions {
  readonly anterior?: boolean;
  readonly todoImportado?: boolean;
}

export async function showSummary(
  { anterior = false, todoImportado = false }: SummaryOptions,
  self: Command,
): Promise<void> {
  const now = systemClock.now();
  const runtime = loadLocalRuntime(getGlobalOptions(self));
  const { config, environment } = runtime;
  const cuit = resolveCuit(config);
  // En testing no se le pregunta nada a ARCA ni a la persona: nunca se puede comprobar.
  const ports =
    environment === 'testing'
      ? undefined
      : openSummaryPorts(
          createArcaQuery(self, (arca) => arca).gateway,
          { cuit, environment },
          () => createExportQuery(self).gateway,
        );
  const confirmation = todoImportado
    ? 'todo-importado'
    : ports && !runtime.outputJson && isInteractiveTerminal()
      ? await askImportConfirmation(confirmationRange(now, anterior))
      : 'sin-preguntar';
  const waiting = waitingSpinner(runtime);
  const summary = await withQuerySpinner(runtime, (spinner) => {
    waiting.follow(spinner);

    return readSummary({ anterior, confirmation, cuit, now, onWaiting: waiting.onWaiting, ports, runtime });
  }).finally(() => waiting.stop());

  writeQueryOutput(runtime satisfies Pick<CliLocalRuntime, 'outputJson'>, {
    json: () => serializeSummary(summary, { cuit, environment }),
    text: () => formatSummaryAsText(summary),
  });
}
