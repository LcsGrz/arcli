import type { Command } from 'commander';

import { type ExportOptions, registerExportOptions, rejectExportInSubcommands } from '../export-options';
import { registerEnvironmentOptions, registerJsonOption } from '../global-options';
import { configureSpanishHelp } from '../help';
import { createDiscardPendingsHelp, createPendingsHelp, createRetryPendingsHelp } from '../pending-help';

import type { RetryPendingsOptions } from './pending-retry.action';

export function registerPendingsCommand(program: Command): void {
  const pendingsCommand = registerJsonOption(
    registerEnvironmentOptions(
      registerExportOptions(
        program
          .command('pendientes')
          .description(
            'los comprobantes que quedaron sin confirmar o sin enviar: verlos, reintentarlos o descartarlos',
          ),
      ),
    ),
  )
    .addHelpText('after', createPendingsHelp())
    .action(async (options: ExportOptions, command: Command) =>
      (await import('./pending.action')).listPendings(options, command),
    );

  configureSpanishHelp(pendingsCommand);
  rejectExportInSubcommands(pendingsCommand);

  const discardCommand = registerJsonOption(
    registerEnvironmentOptions(
      pendingsCommand
        .command('descartar')
        .argument('<id...>', 'los ids de `arcli pendientes`, enteros o su principio')
        .description('sacar pendientes de la lista: antes consulta en ARCA que no estén emitidos'),
    ),
  )
    .option('--confirmar', 'descartar sin preguntar (sin terminal o con --json, hace falta)')
    .addHelpText('after', createDiscardPendingsHelp())
    .action(async (ids: string[], options: { readonly confirmar?: boolean }, command: Command) =>
      (await import('./pending.action')).discardPendings(ids, options.confirmar === true, command),
    );

  configureSpanishHelp(discardCommand);

  const retryCommand = registerJsonOption(
    registerEnvironmentOptions(
      pendingsCommand
        .command('reintentar')
        .argument(
          '[id...]',
          'los ids de `arcli pendientes`, enteros o su principio; sin ids, todos menos los que hay que revisar',
        )
        .description('emitir los pendientes: antes consulta en ARCA que no estén emitidos'),
    ),
  )
    .option('--emitir', 'emitir sin preguntar (sin terminal o con --json, hace falta)')
    .option(
      '--fecha <fecha>',
      'fecha para los que tienen una que ARCA ya no acepta; acepta D, D/M, D/M/YY o D/M/YYYY con - o /, hoy, ayer, mañana, +N o -N (días desde hoy)',
    )
    .option('--es-otra-venta', 'emitir con un número nuevo uno que ARCA puede tener ya emitido (con un solo id)')
    .addHelpText('after', createRetryPendingsHelp())
    .action(async (ids: string[], options: RetryPendingsOptions, command: Command) =>
      (await import('./pending-retry.action')).retryPendingsCommand(ids, options, command),
    );

  configureSpanishHelp(retryCommand);
}
