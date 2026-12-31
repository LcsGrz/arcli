import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createPadronHelp } from '../help';

export function registerPadronCommand(program: Command): void {
  const command = program
    .command('padron')
    .argument('<cuit>', 'CUIT a consultar')
    .description('consultar en el padrón de ARCA el nombre, domicilio y condición IVA de un CUIT')
    .addHelpText('after', createPadronHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async (cuit: string, _options: unknown, self: Command) =>
    (await import('./padron.action')).queryPadron(cuit, self),
  );
}
