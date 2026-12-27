import type { Command } from 'commander';

import { OUTSIDE_SOURCES } from '../../modules/billed-summary/billed-summary.sources';
import { registerExportOptions } from '../export-options';
import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createSummaryHelp } from '../help';

import type { SummaryOptions } from './summary.action';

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

  registerExportOptions(command, 'escribirlo');
  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async (options: SummaryOptions, self: Command) =>
    (await import('./summary.action')).showSummary(options, self),
  );
}
