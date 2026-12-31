import type { Command } from 'commander';

import { configureSpanishHelp } from '../help';

import { registerFceObligationCommand } from './fce-obligation.command';
import { registerFceStatusCommand } from './fce-status.command';

/**
 * `arcli fce`: las consultas de Factura de Crédito Electrónica. Solo agrupa: no tiene flags propios ni emite (se emite
 * con `fcea`, `fceb` y `fcec`).
 */
export function registerFceCommands(program: Command): void {
  const command = program
    .command('fce')
    .description('consultas de Facturas de Crédito Electrónicas (FCE): `estado` y `obligado`');

  configureSpanishHelp(command);
  registerFceObligationCommand(command.command('obligado'));
  registerFceStatusCommand(command.command('estado'));
  // El nombre publicado antes de `fce obligado`: sigue andando igual, fuera de la ayuda.
  registerFceObligationCommand(program.command('fce-obligado', { hidden: true }));
}
