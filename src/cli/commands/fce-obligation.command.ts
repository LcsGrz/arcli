import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createFceObligationHelp } from '../help';

export function registerFceObligationCommand(program: Command): void {
  const command = program
    .command('fce-obligado')
    .argument('<cuit>', 'CUIT del receptor a consultar')
    .description('consultar si un receptor está obligado a recibir Factura de Crédito Electrónica (FCE)')
    .option(
      '-f, --fecha <fecha>',
      'fecha de emisión a consultar; por defecto hoy. Acepta hoy, ayer, +N y -N (días desde hoy)',
    )
    .addHelpText('after', createFceObligationHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async (cuit: string, options: { fecha?: string }, self: Command) =>
    (await import('./fce-obligation.action')).queryFceObligation(cuit, options, self),
  );
}
