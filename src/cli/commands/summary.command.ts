import type { Command } from 'commander';

import { OUTSIDE_SOURCES, serializeSummary } from '../../modules/billed-summary/billed-summary.presenter';
import { resolveCuit } from '../../modules/config/arca-profile';
import { systemClock } from '../../services/time/system-clock';
import { createArcaQuery, createExportQuery, withQuerySpinner, writeQueryOutput } from '../arca-query';
import { type CliLocalRuntime, loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions, registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createSummaryHelp } from '../help';
import { isInteractiveTerminal } from '../interactive-terminal';
import { formatSummaryAsText } from '../summary-output';
import { askImportConfirmation, openSummaryPorts, readSummary } from '../summary-run';
import { waitingSpinner } from '../voucher-query';

interface SummaryOptions {
  readonly anterior?: boolean;
  readonly todoImportado?: boolean;
}

/**
 * `arcli resumen`: cuánto facturaste en los 12 meses que ARCA mira en la recategorización y, solo si se comprobó que no
 * falta ningún comprobante, cuánto te queda del tope. No escribe en la base ni emite.
 */
export function registerSummaryCommand(program: Command): void {
  const command = program
    .command('resumen')
    .description('ver cuánto facturaste en los 12 meses del monotributo y cuánto te queda del tope (experimental)')
    .option('--anterior', 'el período que cerró con el último semestre, en lugar del que está en curso')
    .option(
      '--todo-importado',
      `afirmar que ya está guardado todo lo que no emitiste con ARCLI en esta computadora (${OUTSIDE_SOURCES}), sin que se pregunte`,
    )
    .addHelpText('after', createSummaryHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async ({ anterior = false, todoImportado = false }: SummaryOptions, self: Command) => {
    const now = systemClock.now();
    const runtime = loadLocalRuntime(getGlobalOptions(self));
    const { config, environment } = runtime;
    const cuit = resolveCuit(config);
    // En testing no se le pregunta nada a ARCA ni a la persona: nunca se puede comprobar.
    const ports =
      environment === 'testing'
        ? undefined
        : openSummaryPorts(createArcaQuery(self, (arca) => arca).gateway, cuit, () => createExportQuery(self).gateway);
    const confirmation = todoImportado
      ? 'todo-importado'
      : ports && !runtime.outputJson && isInteractiveTerminal()
        ? await askImportConfirmation(now, anterior)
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
  });
}
