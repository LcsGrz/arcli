import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createFceStatusHelp } from '../help';
import { cuitOption } from '../option-parsers';

import type { FceStatusOptions } from './fce-status.action';

export function registerFceStatusCommand(program: Command): void {
  const command = program
    .command('fce-estado')
    .description('ver si aceptaron o rechazaron tus Facturas de Crédito Electrónicas (FCE), y hasta cuándo pueden')
    .option('--recibidas', 'las que te hicieron a vos, en lugar de las que emitiste')
    .option(
      '--desde <fecha>',
      'emitidas desde ese día (por defecto, hace 90 días); también hoy, ayer, -N, mes-actual o mes-pasado',
    )
    .option('--hasta <fecha>', 'último día, con --desde (por defecto, hoy); acepta lo mismo que --desde')
    .option('--estado <estado>', 'solo las de un estado: pendiente, recibido, aceptado, rechazado o informado')
    .option('--cuit <cuit>', 'solo las de ese comprador o, con --recibidas, de ese vendedor', cuitOption('--cuit'))
    .addHelpText('after', createFceStatusHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async (options: FceStatusOptions, self: Command) =>
    (await import('./fce-status.action')).queryFceStatus(options, self),
  );
}
