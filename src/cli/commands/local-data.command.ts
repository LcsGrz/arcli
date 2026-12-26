import type { Command } from 'commander';

import { registerEnvironmentOptions, registerJsonOption } from '../global-options';
import { configureSpanishHelp, createLocalDataHelp } from '../help';

import type { LocalDataCommandOptions } from './local-data.action';

export function registerLocalDataCommand(program: Command): void {
  const datosCommand = registerJsonOption(
    registerEnvironmentOptions(
      program
        .command('datos')
        .description('ver los comprobantes, clientes e ítems guardados en esta computadora, sus copias y volver a una'),
    ),
  )
    .addHelpText('after', createLocalDataHelp())
    .action(async (_options: unknown, command: Command) => (await import('./local-data.action')).showStatus(command));

  configureSpanishHelp(datosCommand);

  const copiasCommand = registerJsonOption(
    registerEnvironmentOptions(
      datosCommand
        .command('copias')
        .description('listar las copias de la base, de la más nueva a la más vieja (comprobantes del entorno)'),
    ),
  )
    .option('--clientes', 'las de la base de clientes e ítems en vez de la de comprobantes')
    .option('--recibidos', 'las de los comprobantes recibidos')
    .action(async (options: LocalDataCommandOptions, command: Command) =>
      (await import('./local-data.action')).showBackups(command, options),
    );
  configureSpanishHelp(copiasCommand);

  const restaurarCommand = registerJsonOption(
    registerEnvironmentOptions(
      datosCommand
        .command('restaurar')
        .argument('<copia>', 'el nombre de una copia de `arcli datos copias`, o `ultima` para la más nueva')
        .description('volver a una copia: la base actual queda apartada, no se borra'),
    ),
  )
    .option('--clientes', 'restaurar la base de clientes e ítems (con `ultima`, su copia más nueva)')
    .option('--recibidos', 'restaurar los comprobantes recibidos (con `ultima`, su copia más nueva)')
    .option('--reemplazar', 'restaurar sin preguntar')
    .action(async (backup: string, options: LocalDataCommandOptions, command: Command) =>
      (await import('./local-data.action')).restore(backup, command, options),
    );
  configureSpanishHelp(restaurarCommand);
}
